import { NotFoundError, requestStorage, sql } from "@qino/qino";
import { cms, policyOf, sanitizeHtml } from "@qino/qino/cms";

import type { App, Ctx, Usr } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Changed texts remembered for clients that were away; older ones are told to reload. */
const REMEMBERED = 2000;

/** Messages kept per page, and for how long once nobody is there any more. */
const MESSAGES = 50;
const FORGET_MS = 60 * 60_000;

/** One open page of an editor. `text` is what its user is editing. */
export type Stream = {
  client: string;
  node: number;
  user: Usr;
  name: string;
  text: number;
  lang: string;
  /** `seq` only on what must not be missed: the browser asks for all after the last one. */
  send(message: Record<string, unknown> & { seq?: number }): void;
  close(): void;
};

/** What someone wrote to the others on a page; `text` is the one it is about, or 0. */
type Message = { id: number; user: number; name: string; value: string; text: number; lang: string };

type Write = { id: number; lang: string; text: string };
type Author = { by?: string; seen?: number; name?: string };

/** Who has which page open for editing, and the text changes they are told about. */
class Hub {
  #app: App;
  #streams = new Map<string, Stream>();
  #changed = new Map<string, { id: number; lang: string; seq: number }>(); // oldest first
  #seq = Date.now(); // also a time, so a page can say from when on it wants the changes
  #from = this.#seq; // changes after this one are all remembered
  #messages = new Map<number, { list: Message[]; left: number }>(); // by node; `left`: when the last editor went
  #queue: Promise<unknown> = Promise.resolve(); // keeps the order of the writes

  constructor(app: App) {
    this.#app = app;
  }

  /** Subscribe a page; it first gets what changed after `since`. */
  open(stream: Stream, since: number): void {
    const old = this.#streams.get(stream.client);
    if (old && Number(old.user) !== Number(stream.user)) throw new NotFoundError();
    this.#streams.set(stream.client, stream);
    old?.close();
    this.#announce(stream.node);
    this.#forget();
    this.#tell(stream.node, [stream]);
    this.#enqueue(() => this.#catchUp(stream, since));
  }

  leave(stream: Stream): void {
    if (this.#streams.get(stream.client) !== stream) return; // already replaced by a reconnect
    this.#streams.delete(stream.client);
    this.#announce(stream.node);
    const messages = this.#messages.get(stream.node);
    if (messages) messages.left = Date.now();
  }

  /** `text` 0: no longer editing. */
  editing(user: Usr | null, client: string, text: number, lang: string): void {
    const stream = Object.assign(this.#own(user, client), { text, lang });
    this.#announce(stream.node);
  }

  /** Write to everyone on the page. */
  say(user: Usr | null, client: string, message: Pick<Message, "value" | "text" | "lang">): void {
    const { node, name } = this.#own(user, client);
    const { list } = this.#messages.getOrInsertComputed(node, () => ({ list: [], left: 0 }));
    list.push({ id: Math.max(Date.now(), (list.at(-1)?.id ?? 0) + 1), user: Number(user), name, ...message });
    if (list.length > MESSAGES) list.shift();
    this.#tell(node, this.#on(node));
  }

  #own(user: Usr | null, client: string) {
    const stream = this.#streams.get(client);
    if (!stream || Number(stream.user) !== Number(user)) throw new NotFoundError();
    return stream;
  }

  #on(node: number) {
    return [...this.#streams.values()].filter((stream) => stream.node === node);
  }

  #tell(node: number, streams: Stream[]) {
    const list = this.#messages.get(node)?.list;
    if (list) for (const stream of streams) stream.send({ type: "messages", messages: list.map(({ user, ...message }) => ({ ...message, mine: user === Number(stream.user) })) });
  }

  #forget() {
    for (const [node, { left }] of this.#messages) if (left < Date.now() - FORGET_MS && !this.#on(node).length) this.#messages.delete(node);
  }

  close(): void {
    for (const stream of [...this.#streams.values()]) stream.close();
  }

  /** A text was written. The access check runs later, in the background of the writing request. */
  changed({ id, lang, text }: Write): void {
    const seq = this.#seq = Math.max(Date.now(), this.#seq + 1);
    const key = id + ":" + lang;
    this.#changed.delete(key);
    this.#changed.set(key, { id, lang, seq });
    if (this.#changed.size > REMEMBERED) {
      const [oldest, change] = this.#changed.entries().next().value!;
      this.#changed.delete(oldest);
      this.#from = change.seq;
    }
    const ctx = requestStorage.getStore();
    if (!this.#streams.size || !ctx) return; // without a request (cron) there is nobody to check access with
    const author = this.#author(ctx, id);
    this.#enqueue(async () => {
      const message = { type: "text", seq, id, lang, value: sanitizeHtml(text, policyOf(this.#app)), ...author };
      const nodes = await this.#nodes(id);
      for (const stream of [...this.#streams.values()]) if (await this.#allowed(nodes, stream)) stream.send(message);
    });
  }

  /** Who wrote. An editor's own save names its page and the last change that page had seen. */
  #author(ctx: Ctx, id: number): Author {
    const name = nameOf(ctx.user);
    if (ctx.req.method !== "PUT" || !ctx.req.appPath.endsWith(`/cms/txt/${id}`)) return { name };
    const [client, seen] = (ctx.req.header("x-qino-collaborate") ?? "").split(";");
    const known = Number(this.#streams.get(client)?.user) === Number(ctx.user);
    return known ? { name, by: client, seen: Number(seen) || 0 } : { name };
  }

  async #catchUp(stream: Stream, since: number) {
    if (since < this.#from) return stream.send({ type: "stale", seq: this.#seq });
    for (const { id, lang, seq } of [...this.#changed.values()]) {
      if (seq <= since || !await this.#allowed(await this.#nodes(id), stream)) continue;
      const text = await this.#app.db.one`SELECT text FROM text_lang WHERE text_id = ${id} AND lang = ${lang}`;
      stream.send({ type: "text", seq, id, lang, value: sanitizeHtml(String(text ?? ""), policyOf(this.#app)) });
    }
  }

  async #nodes(textId: number) {
    const ids = await this.#app.db.col`SELECT page_id FROM page_text WHERE text_id = ${textId}
      UNION SELECT id FROM page WHERE title_id = ${textId}`;
    return Promise.all(ids.map((id) => cms(this.#app).node(Number(id))));
  }

  async #allowed(nodes: Node[], { user }: Stream) {
    for (const node of nodes) if (await node.access(user) > 1) return true;
    return false;
  }

  /** Tell everyone on a page who is there. */
  #announce(node: number) {
    const streams = this.#on(node);
    const people = streams.map(({ client, name, text, lang }) => ({ client, name, text, lang }));
    for (const stream of streams) stream.send({ type: "people", people });
  }

  #enqueue(fn: () => Promise<unknown>) {
    this.#queue = this.#queue.then(fn).catch((e) => console.error("cms.collaborate:", e));
  }
}

export const nameOf = (user?: Usr | null): string =>
  [user?.given_name, user?.family_name].filter(Boolean).join(" ") || String(user?.username ?? "");

const hubs = new WeakMap<App, Hub>();

/** One per app, so tenants never meet. */
export const hub = (app: App): Hub => hubs.getOrInsertComputed(app, () => new Hub(app));

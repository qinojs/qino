import { NotFoundError, requestStorage, sql } from "@qino/qino";
import { cms, policyOf, sanitizeHtml } from "@qino/qino/cms";

import type { App, Ctx, Usr } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Changes remembered for clients that were away; older ones are told to reload. */
const REMEMBERED = 500;

/** Messages kept per page, and for how long once nobody is there any more. */
const MESSAGES = 50;
const FORGET_MS = 60 * 60_000;

/** One open page of an editor. `text` is what its user is editing. */
export type Stream = {
  client: string;
  node: number;
  title: string;
  user: Usr;
  name: string;
  text: number;
  lang: string;
  /** `seq` only on what must not be missed: the browser asks for all after the last one. */
  send(message: Record<string, unknown> & { seq?: number }): void;
  close(): void;
};

/** What the pages are told; a text goes without its value, which is read when needed. */
type Change = { type: "text"; id: number; lang: string } | { type: "node"; id: number; parent: number; moved: boolean };

/** What someone wrote to the others on a page; `text` is the one it is about, or 0. */
type Message = { id: number; user: number; name: string; value: string; text: number; lang: string };

/** Who has which page open for editing, and the changes they are told about. */
class Hub {
  #app: App;
  #streams = new Map<string, Stream>();
  #changed = new Map<string, Change & { seq: number }>(); // oldest first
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
    old?.close();
    this.#streams.set(stream.client, stream);
    this.#announce(stream.node);
    this.#company(stream);
    this.#forget();
    this.#tell(stream.node, [stream]);
    this.#enqueue(async () => {
      for (const other of [...this.#streams.values()]) if (other.text) await this.#elsewhere(other, [stream]);
      await this.#catchUp(stream, since);
    });
  }

  leave(stream: Stream): void {
    if (this.#streams.get(stream.client) !== stream) return; // already gone
    this.#streams.delete(stream.client);
    this.#announce(stream.node);
    this.#company();
    if (stream.text) this.#enqueue(() => this.#elsewhere(Object.assign(stream, { text: 0 })));
    const messages = this.#messages.get(stream.node);
    if (messages) messages.left = Date.now();
  }

  close(): void {
    for (const stream of [...this.#streams.values()]) stream.close();
  }

  /** `text` 0: no longer editing. */
  editing(user: Usr | null, client: string, what: Pick<Stream, "text" | "lang">): void {
    const stream = Object.assign(this.#own(user, client), what);
    this.#announce(stream.node);
    this.#enqueue(() => this.#elsewhere(stream));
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
    if (!list) return;
    for (const stream of streams) {
      const mine = Number(stream.user);
      stream.send({ type: "messages", messages: list.map(({ user, ...message }) => ({ ...message, mine: user === mine })) });
    }
  }

  #forget() {
    const before = Date.now() - FORGET_MS;
    for (const [node, { left }] of this.#messages) {
      if (left < before && !this.#on(node).length) this.#messages.delete(node);
    }
  }

  /** A text was written. The access check runs later, in the background of the writing request. */
  changed({ id, lang, text }: { id: number; lang: string; text: string }): void {
    const seq = this.#remember(`text:${id}:${lang}`, { type: "text", id, lang });
    const ctx = requestStorage.getStore();
    if (!this.#streams.size || !ctx) return; // without a request (cron) there is nobody to check access with
    const author = this.#author(ctx, id);
    this.#enqueue(async () => {
      const message = { type: "text", seq, id, lang, value: sanitizeHtml(text, policyOf(this.#app)), ...author };
      const nodes = (await this.#nodes([id])).get(id);
      for (const stream of [...this.#streams.values()]) {
        if (await allowed(nodes, stream)) stream.send(message);
      }
    });
  }

  /** A block or its files changed. `moved`: also where it stands, `parent` is what holds it now, 0 if unknown. */
  nodeChanged({ id, parent = 0, moved = false }: { id: number; parent?: number; moved?: boolean }): void {
    const ctx = requestStorage.getStore();
    // what rendering creates must not make the others render, and so on
    if (!ctx || ctx.req.method === "GET" || /\/cms\/node\/[^/]+\/html(\/|$)/.test("/" + ctx.req.appPath)) return;
    const change = { type: "node" as const, id, parent, moved };
    const seq = this.#remember(`node:${id}:${moved}`, change);
    const by = this.#page(ctx)?.by;
    this.#enqueue(async () => {
      // only ids: the page asks for the html, which checks the access
      for (const stream of this.#streams.values()) if (stream.client !== by) stream.send({ ...change, seq });
    });
  }

  /** A file got other content: an upload into a placeholder touches nothing else. */
  fileChanged(id: number): void {
    this.#enqueue(async () => {
      for (const node of await this.#app.db.col`SELECT page_id FROM page_file WHERE file_id = ${id}`) this.nodeChanged({ id: Number(node) });
    });
  }

  #remember(key: string, change: Change) {
    const seq = this.#seq = Math.max(Date.now(), this.#seq + 1);
    this.#changed.delete(key);
    this.#changed.set(key, { ...change, seq });
    if (this.#changed.size > REMEMBERED) {
      const [oldest, { seq }] = this.#changed.entries().next().value!;
      this.#changed.delete(oldest);
      this.#from = seq;
    }
    return seq;
  }

  /** The open page a request comes from, and the last change it had seen. */
  #page(ctx: Ctx) {
    const [by, seen] = (ctx.req.header("x-qino-collaborate") ?? "").split(";");
    if (Number(this.#streams.get(by)?.user) === Number(ctx.user)) return { by, seen: Number(seen) || 0 };
  }

  /** Who wrote. An editor's own save names its page and the last change that page had seen. */
  #author(ctx: Ctx, id: number) {
    const name = nameOf(ctx.user);
    const own = ctx.req.method === "PUT" && ctx.req.appPath.endsWith(`/cms/txt/${id}`);
    return { name, ...(own ? this.#page(ctx) : undefined) };
  }

  async #catchUp(stream: Stream, since: number) {
    if (since < this.#from) return stream.send({ type: "stale", seq: this.#seq });
    const missed = [...this.#changed.values()].filter(({ seq }) => seq > since);
    if (!missed.length) return;
    const ids = [...new Set(missed.filter(({ type }) => type === "text").map(({ id }) => id))];
    const [nodes, rows] = !ids.length ? [new Map<number, Node[]>(), []] : await Promise.all([
      this.#nodes(ids),
      this.#app.db.query`SELECT text_id, lang, text FROM text_lang WHERE ${sql.in("text_id", ids)}`,
    ]);
    const texts = new Map(rows.map((row) => [row.text_id + ":" + row.lang, String(row.text ?? "")]));
    for (const change of missed) {
      if (change.type === "node") {
        stream.send(change);
        continue;
      }
      const { id, lang, seq } = change;
      if (!await allowed(nodes.get(id), stream)) continue;
      stream.send({ type: "text", seq, id, lang, value: sanitizeHtml(texts.get(id + ":" + lang) ?? "", policyOf(this.#app)) });
    }
  }

  /** The nodes that show each text, as content or title. */
  async #nodes(textIds: number[]) {
    const rows = await this.#app.db.query`SELECT text_id, page_id AS node_id FROM page_text WHERE ${sql.in("text_id", textIds)}
      UNION SELECT title_id, id FROM page WHERE ${sql.in("title_id", textIds)}`;
    const nodes = new Map<number, Node[]>();
    for (const { text_id, node_id } of rows) {
      nodes.getOrInsertComputed(Number(text_id), () => []).push(await cms(this.#app).node(Number(node_id)));
    }
    return nodes;
  }

  /** Tell everyone on a page who is there. */
  #announce(node: number) {
    const streams = this.#on(node);
    const people = streams.map(({ client, name, text, lang }) => ({ client, name, text, lang }));
    for (const stream of streams) stream.send({ type: "people", people });
  }

  /** Tell whether anyone else is editing on this site: alone, a page need not say what it edits. */
  #company(added?: Stream) {
    const others = this.#streams.size > 1;
    const changed = this.#streams.size === (added ? 2 : 1);
    for (const stream of changed ? [...this.#streams.values()] : added ? [added] : []) stream.send({ type: "company", others });
  }

  /** Tell other pages what someone edits: the same text may stand there too. */
  async #elsewhere({ client, name, text, lang, node, title }: Stream, to = [...this.#streams.values()]) {
    to = to.filter((stream) => stream.node !== node); // the others know, see #announce
    if (!text) return to.forEach((stream) => stream.send({ type: "elsewhere", client, text }));
    if (!to.length) return;
    const nodes = (await this.#nodes([text])).get(text);
    const page = await cms(this.#app).node(node);
    for (const stream of to) {
      if (await allowed(nodes, stream)) {
        stream.send({ type: "elsewhere", client, name, text, lang, page: await page.access(stream.user) > 0 ? title : "" });
      }
    }
  }

  #enqueue(fn: () => Promise<unknown>) {
    this.#queue = this.#queue.then(fn).catch((e) => console.error("cms.collaborate:", e));
  }
}

/** May the user of `stream` edit one of `nodes`? */
async function allowed(nodes: Node[] = [], { user }: Stream) {
  for (const node of nodes) if (await node.access(user) > 1) return true;
  return false;
}

export const nameOf = (user?: Usr | null): string =>
  [user?.given_name, user?.family_name].filter(Boolean).join(" ") || String(user?.username ?? "");

const hubs = new WeakMap<App, Hub>();

/** One per app, so tenants never meet. */
export const hub = (app: App): Hub => hubs.getOrInsertComputed(app, () => new Hub(app));

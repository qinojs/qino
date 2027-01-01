import { AccessError, getCtx, html } from "@qino/qino";
import { level, ready, urgency } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.dashboard.tasks";
/** The tasks behind a link are asked for at most every half a minute. */
const TTL = 30_000;
const EMPTY = { due: "", start: "", priority: 0, estimate: 0, created: 0 };

const settingsSchema = {
  properties: {
    links: { type: "string", "x-multiline": true, description: "Links to tasks of other qino sites, one per line, made there in the details of a task: it and the ones below it show here, to tick off." },
    usr: { type: "integer", minimum: 0, default: 0, description: "Only the tasks this user is responsible for, by their id there; 0: everyone's." },
    count: { type: "integer", minimum: 1, default: 10, description: "At most this many tasks." },
    url: { type: "string", description: "Where the heading links to, e.g. the page with all tasks." },
    title: { type: "string", description: "Heading of the tile." },
  },
};

const lists = new WeakMap<App, Map<string, { at: number; tasks: Promise<Task[]> }>>();
const cache = (app: App) => lists.getOrInsertComputed(app, () => new Map());

const linksOf = (node: Node): URL[] => String(node.settings.links() ?? "").split(/\s+/).map((link) => URL.parse(link))
  .filter((url) => !!url && /^https?:$/.test(url.protocol) && url.pathname.endsWith("/task/link") && url.searchParams.has("token")) as URL[];

/** Call the task API of the site a link leads to, as its guest. */
async function call(link: URL, path: string, body?: unknown) {
  const res = await fetch(new URL(`../api/task/${path}`, link), {
    method: body ? "PATCH" : "GET",
    headers: { authorization: `Bearer ${link.searchParams.get("token")}`, ...body ? { "content-type": "application/json" } : {} },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${link.hostname}: ${res.status}`);
  return res.json();
}

/** All open tasks behind a link, page by page; what the list leaves out as not set is empty. */
async function all(link: URL): Promise<Task[]> {
  const list: Task[] = [];
  for (let page; !page || page.tasks.length && list.length < page.total;) {
    page = await call(link, `tasks?max=200&offset=${list.length}`) as { total: number; tasks: Task[] };
    list.push(...page.tasks.map((task) => ({ ...EMPTY, ...task })));
  }
  return list;
}

/** The open tasks behind a link. */
function load(app: App, link: URL): Promise<Task[]> {
  const map = cache(app), hit = map.get(link.href);
  if (hit && Date.now() - hit.at < TTL) return hit.tasks;
  const tasks = all(link);
  map.set(link.href, { at: Date.now(), tasks });
  tasks.catch(() => map.delete(link.href)); // try again on the next render
  return tasks;
}

/** Those to act on, how urgent each is and what it is part of: not blocked nor to start later, with nothing open below them (then those are). */
export function pick(tasks: Task[], usr = 0): { task: Task; urgency: number; above?: Task }[] {
  const byId = new Map(tasks.map((task) => [task.id, task])), parents = new Set(tasks.map((task) => task.parent_id));
  return tasks.filter((task) => ready(task, parents) && (!usr || task.usr_id === usr))
    .map((task) => ({ task, urgency: urgency(task, byId), above: byId.get(task.parent_id) }));
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME), s = node.settings;
  u2.assets(ctx, ["class/card/card.css"]);
  const title = String(s.title() || "") || await t`Tasks`;
  // Someone's own tasks: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card><header class=-head>${title}</header><p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const links = linksOf(node), url = String(s.url() || "");
  if (!links.length) return html.async`<article class=u2-card><header class=-head>${title}</header><p>${t`Add links to tasks of another site in this tile's settings, made there in the details of a task.`}</p></article>`;

  const head = html`<header class=-head>${url ? html`<a href="${url}" target=_blank rel=noopener>${title}</a>` : title}</header>`;
  // ids are those of each site: `from` says behind which link a task is
  const found = await Promise.all(links.map((link) => load(node.app, link).catch((e) => console.warn(NAME, e.message))));
  const lost = found.some((tasks) => !tasks), usr = Number(s.usr()) || 0;
  const list = found.flatMap((tasks, from) => pick(tasks ?? [], usr).map((one) => ({ ...one, from })))
    .sort((a, b) => b.urgency - a.urgency);
  const shown = list.slice(0, Number(s.count()) || 10), more = list.length - shown.length;
  const now = Temporal.Now.plainDateISO().toString(), date = new Intl.DateTimeFormat(ctx.lang, { day: "numeric", month: "short" });
  const done = await t`Done`, late = await t`Overdue`;
  const rows = shown.map(({ task, above, from }) => {
    const marks = level(task.priority), day = task.due.slice(0, 10), over = !!day && day < now;
    return html`<li><label>
      <input type=checkbox value=${task.id} data-from=${from} title="${done}">
      <span>${above ? html`<small class=-above>${above.title}</small>` : ""}${marks ? html`<span class=-priority>${"!".repeat(marks)}</span> ` : ""}${task.title}</span>
      ${day ? html`<time datetime="${task.due}"${over ? html` class=-late title="${late}"` : ""}>${date.format(new Date(`${day}T12:00:00`))}</time>` : ""}
    </label></li>`;
  });
  return html.async`<article class=u2-card>
    ${head}
    <div class=-body>
      ${lost ? html.async`<p>${t`Not all tasks can be reached.`}</p>` : ""}
      ${rows.length ? html`<ul>${rows}</ul>` : lost ? "" : html.async`<p>${t`Nothing to do.`}</p>`}
      ${more > 0 ? html.async`<small class=-more>${t`and ${more} more`}</small>` : ""}
    </div>
  </article>`;
}

/** Tick a task off, over there: `from` which link. */
async function api(node: Node, { done, from }: { done?: unknown; from?: unknown }): Promise<{ ok: true } | undefined> {
  if (!getCtx().user?.superuser) throw new AccessError();
  const link = linksOf(node)[Number(from)], id = Number(done);
  if (!link || !Number.isInteger(id) || id < 1) return;
  await call(link, `task/${id}`, { done: true });
  cache(node.app).delete(link.href);
  return { ok: true };
}

export const cms = {
  node: {
    render,
    api,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

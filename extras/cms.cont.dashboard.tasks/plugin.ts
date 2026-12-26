import { AccessError, getCtx, html } from "@qino/qino";
import { level, urgency } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.dashboard.tasks";
/** A site is asked at most every half a minute. */
const TTL = 30_000;

const settingsSchema = {
  properties: {
    site: { type: "string", description: "Address of the other qino site, e.g. https://example.com/. Its API key, made there by the user whose tasks these are, belongs in core.keys under the host name." },
    usr: { type: "integer", minimum: 0, default: 0, description: "Only the tasks this user is responsible for, by their id there; 0: all the key's user sees." },
    count: { type: "integer", minimum: 1, default: 10, description: "At most this many tasks." },
    url: { type: "string", description: "Where the heading links to, e.g. the page with all tasks; the site by default." },
    title: { type: "string", description: "Heading of the tile." },
  },
};

const lists = new WeakMap<App, Map<string, { at: number; tasks: Promise<Task[]> }>>();
const cache = (app: App) => lists.getOrInsertComputed(app, () => new Map());

/** The other site and its key; undefined while one is missing. */
async function account(node: Node): Promise<{ site: URL; key: string } | undefined> {
  const site = URL.parse(String(node.settings.site() ?? "").trim());
  if (!site || !/^https?:$/.test(site.protocol)) return;
  const key = String(await node.app.settings.core.keys[site.hostname] ?? "");
  return key ? { site, key } : undefined;
}

/** Call the task API of the other site. */
async function call({ site, key }: { site: URL; key: string }, path: string, body?: unknown) {
  const res = await fetch(new URL(`api/task/${path}`, site), {
    method: body ? "PATCH" : "GET",
    headers: { authorization: `Bearer ${key}`, ...body ? { "content-type": "application/json" } : {} },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`${site.hostname}: ${res.status}`);
  return res.json();
}

/** Those to act on, the most urgent first: with nothing open below them (then those are). */
export function pick(tasks: Task[], usr = 0): Task[] {
  const byId = new Map(tasks.map((task) => [task.id, task])), parents = new Set(tasks.map((task) => task.parent_id));
  return tasks.filter((task) => !parents.has(task.id) && (!usr || task.usr_id === usr))
    .map((task) => [urgency(task, byId), task] as const).sort(([a], [b]) => b - a).map(([, task]) => task);
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME), s = node.settings;
  u2.assets(ctx, ["class/card/card.css"]);
  const title = String(s.title() || "") || await t`Tasks`;
  // Someone's own tasks: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card><header class=-head>${title}</header><p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const at = await account(node);
  if (!at) return html.async`<article class=u2-card><header class=-head>${title}</header><p>${t`Set the address of the other site in this tile's settings, and an API key made there in core.keys, under its host name.`}</p></article>`;

  const head = html`<header class=-head><a href="${String(s.url() || at.site)}" target=_blank rel=noopener>${title}</a></header>`;
  const map = cache(node.app), hit = map.get(at.site.href);
  let tasks = hit && Date.now() - hit.at < TTL ? hit.tasks : undefined;
  if (!tasks) {
    tasks = call(at, "tasks") as Promise<Task[]>;
    map.set(at.site.href, { at: Date.now(), tasks });
    tasks.catch(() => map.delete(at.site.href)); // try again on the next render
  }
  const all = await tasks.catch((e) => console.warn(NAME, e.message));
  if (!all) return html.async`<article class=u2-card>${head}<p>${t`The tasks cannot be reached.`}</p></article>`;

  const list = pick(all, Number(s.usr()) || 0), shown = list.slice(0, Number(s.count()) || 10), more = list.length - shown.length;
  const byId = new Map(all.map((task) => [task.id, task]));
  const now = Temporal.Now.plainDateISO().toString(), date = new Intl.DateTimeFormat(ctx.lang, { day: "numeric", month: "short" });
  const done = await t`Done`, late = await t`Overdue`;
  const rows = shown.map((task) => {
    const above = byId.get(task.parent_id), marks = level(task.priority), day = task.due.slice(0, 10), over = !!day && day < now;
    return html`<li><label>
      <input type=checkbox value=${task.id} title="${done}">
      <span>${above ? html`<small class=-above>${above.title}</small>` : ""}${marks ? html`<span class=-priority>${"!".repeat(marks)}</span> ` : ""}${task.title}</span>
      ${day ? html`<time datetime="${task.due}"${over ? html` class=-late title="${late}"` : ""}>${date.format(new Date(`${day}T12:00:00`))}</time>` : ""}
    </label></li>`;
  });
  return html.async`<article class=u2-card>
    ${head}
    <div class=-body>
      ${rows.length ? html`<ul>${rows}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
      ${more > 0 ? html.async`<small class=-more>${t`and ${more} more`}</small>` : ""}
    </div>
  </article>`;
}

/** Tick a task off, over there. */
async function api(node: Node, { done }: { done?: unknown }): Promise<{ ok: true } | undefined> {
  if (!getCtx().user?.superuser) throw new AccessError();
  const at = await account(node), id = Number(done);
  if (!at || !Number.isInteger(id) || id < 1) return;
  await call(at, `task/${id}`, { done: true });
  cache(node.app).delete(at.site.href);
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

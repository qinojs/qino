import { AccessError, getCtx, html, sql, unixTime } from "@qino/qino";
import { htmlToText } from "@qino/qino/messaging";
import { add, duration, GROUP, level, PATH, person, rests, tasks } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";
import { linkPage } from "./lib/link.ts";

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks";
/** How much of a description its row shows on hover. */
const GIST = 200;

/** A due with a time, in its zone (UTC without one); undefined for a date, none, or one unreadable. */
const moment = (due: string): Temporal.ZonedDateTime | undefined => {
  if (!due.includes("T")) return;
  try {
    return due.includes("[") ? Temporal.ZonedDateTime.from(due) : Temporal.Instant.from(due).toZonedDateTimeISO("UTC");
  } catch {
    return;
  }
};

/** The start of a description as plain text, its lines kept. */
const gist = (html: string) => {
  const text = htmlToText(html);
  return text.length > GIST ? text.slice(0, GIST).trimEnd() + "…" : text;
};

/**
 * Those of `tasks` that have all `words` in the title or description, their own or that of a task above, and that `usr` is
 * responsible for, if given (0: no one); with the ones above them (`above`), to see where they stand.
 */
function find(tasks: Task[], words: string[], usr?: number) {
  const byId = new Map(tasks.map((task) => [task.id, task])), below = Map.groupBy(tasks, (task) => task.parent_id);
  const told = new Set(tasks.filter((task) => {
    const text = `${task.title}\n${htmlToText(task.description ?? "")}\n${task.answer ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  }).map((task) => task.id));
  for (const id of told) for (const task of below.get(id) ?? []) told.add(task.id); // goes on through the ones added
  const hits = new Set(tasks.filter((task) => told.has(task.id) && (usr === undefined || task.usr_id === usr)).map((task) => task.id));
  const above = new Set<number>();
  for (const id of hits) for (let up = byId.get(byId.get(id)!.parent_id); up && !hits.has(up.id); up = byId.get(up.parent_id)) above.add(up.id);
  return { found: tasks.filter((task) => hits.has(task.id) || above.has(task.id)), above };
}

/**
 * One's own tasks and the ones shared with one's groups, as a tree: for no one else's eyes. `vars.done` shows the done ones too.
 * With the setting `task`, only the tasks below that one, under its title: a page for it. It grants nothing: who may
 * not see that task sees nothing. `vars.guest` is for who came by a link: what there is to do, for whom and until
 * when, nothing of how the work is organised.
 */
export async function render(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  if (!ctx.userId) return html.async`<div class=u2-width><p>${t`Please sign in to see your tasks.`}</p></div>`;
  u2.assets(ctx, ["el/ico/ico.js", "el/ico/ico.css", "el/rte/rte.css", "el/time/time.js", "class/unstyle/unstyle.css"]);
  const root = Number(node.settings.task()) || 0;
  // the list a part of its own: shown anew, a dialog over it stays
  return html.async`<div class=u2-width${vars?.done === true ? html` data-done` : ""}${root ? html` data-root=${root}` : ""}${vars?.guest === true ? html` data-guest=${ctx.userId}` : ""}>
  ${vars?.guest === true ? "" : html.async`<form class=-filter role=search>
    <span class=-fields hidden>
      <input type=search name=search autocomplete=off placeholder="${t`Search`}…" aria-label="${t`Search`}">
      <label>${t`Responsible`} <select name=usr_id>
        <option value="">${t`All`}</option>
        <option value=${ctx.userId}>${t`Me`}</option>
        <option value=0>${t`No one`}</option>
      </select></label>
      <label><input type=checkbox name=done${vars?.done === true ? html` checked` : ""}> ${t`Completed`}</label>
    </span>
    <button type=button class=u2-unstyle aria-expanded=false title="${t`Search`}" aria-label="${t`Search`}"><u2-ico icon=search>🔍</u2-ico></button>
  </form>`}
  <div cms-part=list>${list(node, { ctx, vars })}</div>
</div>`;
}

/** The others responsible for the tasks one sees, as options to filter by. Once these can be many: a combobox that asks for what is typed. */
export async function people(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const { app } = node, me = ctx.userId;
  if (!me) return html``;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const seen = (await Promise.all([tasks(app, me), tasks(app, me, { done: true })])).flat();
  const ids = [...new Set(seen.map((task) => task.usr_id))].filter((id) => id && id !== me);
  if (!ids.length) return html``;
  const users = await app.db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", ids)}`;
  const named = users.map((u) => ({ id: Number(u.id), name: String(person(u).name) })).sort((a, b) => a.name.localeCompare(b.name, ctx.lang));
  return html`${named.map(({ id, name }) => html`<option value=${id}>${name}</option>`)}`;
}

/**
 * The tasks, the form for a new one and what goes with them: `vars.done` shows the done ones too, `vars.search` only what
 * has all its words, `vars.usr_id` only what that user is responsible for (0: no one).
 */
export async function list(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  if (!ctx.userId) return html``;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const { db } = node.app, me = ctx.userId;
  const guest = vars?.guest === true, showDone = vars?.done === true, root = Number(node.settings.task()) || 0;
  const [open, done, under] = await Promise.all([
    tasks(node.app, me, { just: !showDone }), showDone ? tasks(node.app, me, { done: true }) : [],
    root ? db.col`WITH RECURSIVE sub(id) AS (SELECT id FROM task WHERE parent_id = ${root}
      UNION ALL SELECT task.id FROM task JOIN sub ON task.parent_id = sub.id) SELECT id FROM sub` : [],
  ]);
  // the open ones first, among their siblings too; below the task the block is set to, if it is
  const all = [...open, ...done], head = root ? all.find((task) => task.id === root) : undefined, kept = new Set(under.map(Number));
  const listed = root ? head ? all.filter((task) => kept.has(task.id)) : [] : all;
  const words = String(vars?.search ?? "").toLowerCase().match(/\S+/g) ?? [];
  const usr = String(vars?.usr_id ?? "") === "" ? undefined : Number(vars!.usr_id), filtered = usr !== undefined || !!words.length;
  const { found: shown, above: context } = filtered ? find(listed, words, usr) : { found: listed, above: undefined };
  const ids = [...shown, ...head ? [head] : []].map((task) => task.id), others = [...new Set([...shown.map((task) => task.usr_id), ...guest ? [me] : []])].filter((id) => id && (guest || id !== me));
  const [shared, names, groups, below, blocking] = await Promise.all([
    ids.length ? db.col`SELECT DISTINCT task_id FROM task_access WHERE ${sql.in("task_id", ids)}` : [],
    others.length ? db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", others)}` : [],
    db.query`SELECT id, name FROM grp WHERE id IN (SELECT grp_id FROM usr_grp WHERE usr_id = ${me}) AND type <> ${GROUP} ORDER BY name, id`,
    // how many tasks stand below each one, at any depth, how many of them are done, and when one last changed
    ids.length ? db.query<{ id: number; n: number; done: number; changed: number }>`WITH RECURSIVE sub (above, id, done, changed) AS (
        SELECT parent_id, id, done, changed FROM task WHERE deleted = 0 AND ${sql.in("parent_id", ids)}
        UNION ALL SELECT sub.above, task.id, task.done, task.changed FROM task JOIN sub ON task.parent_id = sub.id WHERE task.deleted = 0
      ) SELECT above AS id, COUNT(*) AS n, SUM(CASE WHEN done > 0 THEN 1 ELSE 0 END) AS done, MAX(changed) AS changed FROM sub GROUP BY above` : [],
    shown.some((task) => task.blocked) ? db.query<{ task_id: number; depends_on_id: number }>`SELECT task_id, depends_on_id FROM task_dependency JOIN task ON id = depends_on_id
      WHERE done = 0 AND deleted = 0 AND ${sql.in("task_id", ids)} ORDER BY depends_on_id` : [],
  ]);
  const progress = new Map(await Promise.all(below.map(async (r) => {
    const id = Number(r.id), done = Number(r.done), n = Number(r.n);
    const title = await t`${done} of ${n} done`;
    return [id, id === root
      ? guest ? title : html`<small title="${title}">${done} / ${n}</small>`
      : html`<progress class=-progress value=${done} max=${n} title="${title}"></progress>`] as const;
  })));
  const latest = new Map(below.map((r) => [Number(r.id), Number(r.changed)]));
  const sharedIds = new Set(shared.map(Number));
  const who = new Map(names.map((u) => [Number(u.id), person(u).name]));

  const l = {
    done: await t`Done`, title: await t`Title`, due: await t`Due`, shared: await t`Shared`, through: await t`Shared with a task above`,
    add: await t`Add a task below`, overdue: await t`Overdue`, late: await t`Due after the task above`, responsible: await t`Responsible`, estimate: await t`Estimate`, description: await t`Description`, details: await t`Details`, nobody: await t`No one responsible`, next: await t`Up next`, below: await t`Tasks below`,
  };
  // what a blocked task waits for, as far as one sees it, one per line
  const titles = new Map(all.map((task) => [task.id, `"${task.title}"`]));
  const [waitingFor, hidden] = blocking.length ? await Promise.all([t`waiting for:`, t`a task not shared with you`]) : ["", ""];
  const waiting = new Map([...Map.groupBy(blocking, (b) => Number(b.task_id))].map(([id, list]) =>
    [id, [waitingFor, ...list.map((b) => titles.get(Number(b.depends_on_id)) ?? hidden)].join("\n")]));
  // how a priority shows: as many marks as its level, named on hover
  const priority = await Promise.all([t`Low`, t`Medium`, t`High`].map((name) => t`Priority: ${name}`));
  const mark = (task: Task) => {
    const marks = level(task.priority);
    return marks ? html`<button type=button class="u2-unstyle -priority" data-act=edit data-field=priority title="${priority[marks - 1]}" aria-label="${priority[marks - 1]}">${"!".repeat(marks)}</button>` : "";
  };
  // an estimate as a duration, e.g. "1 hr, 30 min"
  const lasts = new Intl.DurationFormat(ctx.lang, { style: "short" });
  const estimate = (min: number) => html`<time datetime=PT${min}M>${lasts.format(duration(min))}</time>`;
  const often: Record<string, string> = {
    "FREQ=DAILY": await t`Daily`, "FREQ=WEEKLY": await t`Weekly`, "FREQ=MONTHLY": await t`Monthly`, "FREQ=YEARLY": await t`Yearly`,
  };
  // a task whose parent isn't in the list (done and hidden, or not shared) stands at the top
  const top = head?.id ?? 0, known = new Set(shown.map((task) => task.id));
  const children = Map.groupBy(shown, (task) => known.has(task.parent_id) ? task.parent_id : top);
  // a date that can't hold: past, or after the nearest open task above that has one
  const today = Temporal.Now.plainDateISO().toString(), day = (task: Task) => task.due.slice(0, 10);
  const warn = (task: Task, above?: Task): [string, string] | undefined =>
    task.done || !task.due ? undefined : day(task) < today ? ["-overdue", l.overdue] : above && day(task) > day(above) ? ["-late", l.late] : undefined;
  // a timestamp keeps its time: shown, and edited, as the wall time in its zone
  const due = (task: Task, above?: Task) => {
    const [state, why] = warn(task, above) ?? [], at = moment(task.due);
    const value = at ? html` type=datetime-local value="${at.toPlainDateTime().toString({ smallestUnit: "minute" })}" data-zone="${at.timeZoneId}"` : html` type=date value="${day(task)}"`;
    return html`<input class="-due${state ? ` ${state}` : ""}"${why ? html` title="${why}"` : ""}${value} aria-label="${l.due}">`;
  };
  // for a guest, to read
  const until = async (task: Task) => {
    const at = moment(task.due), format = { day: "numeric", month: "short", ...at ? { hour: "numeric", minute: "2-digit" } as const : {} } as const;
    const text = at ? at.toLocaleString(ctx.lang, format) : Temporal.PlainDate.from(day(task)).toLocaleString(ctx.lang, format);
    return [task.id, html`<small class="${warn(task)?.[0] ?? ""}">${await t`by ${text}`}</small>`] as const;
  };
  const untils = new Map(guest ? await Promise.all(shown.filter((task) => task.due).map(until)) : []);
  // one that rests: from when, in place of its due
  const from = new Map(guest ? [] : await Promise.all(shown.filter((task) => !task.done && rests(task)).map(async (task) => {
    const date = Temporal.PlainDate.from(task.start), year = date.year === Temporal.Now.plainDateISO().year ? undefined : "numeric";
    return [task.id, await t`from ${date.toLocaleString(ctx.lang, { day: "numeric", month: "short", year })}`] as const;
  })));
  const forYou = await t`For you`, openIt = await t`Open`;
  const plain = (task: Task) => html`
      <div class=-what>
        <button type=button class="u2-unstyle -name" data-act=edit>${task.title}</button>
        ${task.description && !task.done ? html`<p class=-gist>${gist(task.description)}</p>` : ""}
      </div>
      <span class=-side>
        ${untils.get(task.id)}
        ${task.usr_id === me ? html`<mark>${forYou}</mark>` : task.usr_id ? html`<small class=-who>${who.get(task.usr_id)}</small>` : ""}
        <button type=button data-act=edit>${openIt}</button>
      </span>`;
  // the step a task is at, if someone does it: the first open one below it
  const nextOf = (id: number) => children.get(id)?.find((step) => !step.done && step.usr_id);
  // when something last happened on a task or below it: an old time tells that who is at it is stuck
  const since = (task: Task) => {
    const at = Math.max(Number(task.changed), latest.get(task.id) ?? 0);
    return at ? html` ${u2.el.time(at, { narrow: true })}` : "";
  };
  // the same at any depth, if someone else does it: what a task folded in still tells
  const at = (id: number) => {
    let step: Task | undefined;
    for (let next = nextOf(id); next; next = nextOf(next.id)) step = next;
    return step && step.usr_id !== me ? html`<output class=-at title="${l.next}"><small>${who.get(step.usr_id)}: ${step.title}${since(step)}</small></output>` : "";
  };
  const closed: Record<string, unknown> = ctx.settings[NAME].closed() ?? {};
  // `sharedAbove`: a task above is shared, and so this one with it
  const items = (parent: number, above?: Task, sharedAbove = false): HtmlString[] => (children.get(parent) ?? []).map((task) => {
    const sharedHere = sharedIds.has(task.id), next = parent ? nextOf(parent) : undefined;
    const parted = children.has(task.id), shut = parted && !filtered && !!closed[task.id];
    const state = [task.done && (showDone ? "-done" : "-leaving"), shut && "-closed", !guest && !task.done && task.blocked && "-blocked", from.has(task.id) && "-resting", context?.has(task.id) && "-context"].filter(Boolean).join(" ");
    return html`<li data-id=${task.id} data-repeat="${task.repeat}"${state ? html` class="${state}"` : ""}${task.done && !showDone ? html` style="--age:${unixTime() - task.done}s"` : ""}>
    <div class=-row>
      <span class=-check>${parted ? html`<button type=button class="u2-unstyle -fold" data-act=fold aria-expanded=${!shut} title="${l.below}" aria-label="${l.below}"></button>` : ""}<input type=checkbox aria-label="${l.done}"${task.done ? html` checked` : task.ask ? html` data-ask="${task.ask}"` : ""}>${progress.get(task.id)}</span>
      ${guest ? plain(task) : html`${mark(task)}
      <textarea class=-title rows=1 required aria-label="${l.title}"${waiting.has(task.id) && !task.done ? html` title="${waiting.get(task.id)}"` : ""}>${task.title}</textarea>
      <span class=-side>
        ${parted ? at(task.id) : ""}
        ${waiting.has(task.id) && !task.done ? html`<button type=button class="u2-unstyle -waiting" data-act=edit data-field=dependencies title="${waiting.get(task.id)}" aria-label="${waiting.get(task.id)}"><u2-ico icon=hourglass_empty>⏳</u2-ico></button>` : ""}
        ${task.description ? html`<button type=button class="u2-unstyle -noted" data-act=note aria-expanded=false title="${gist(task.description)}" aria-label="${l.description}"><u2-ico icon=notes>≡</u2-ico></button>` : ""}
        ${task.estimate ? html`<button type=button class="u2-unstyle -estimate" data-act=edit data-field=estimate title="${l.estimate}"><small>${estimate(task.estimate)}</small></button>` : ""}
        ${task.usr_id === me ? "" : html`<button type=button class="u2-unstyle -who${task === next ? " -next" : ""}" data-act=edit data-field=usr_id title="${l.responsible}${task === next ? ` · ${l.next}` : ""}"><small>${task.usr_id ? who.get(task.usr_id) : l.nobody}${task.usr_id && !task.done && (task === next || parent === top) ? since(task) : ""}</small></button>`}
        ${sharedHere || sharedAbove ? html`<button type=button class="u2-unstyle -shared${sharedHere ? "" : " -through"}" data-act=edit data-field=shared title="${sharedHere ? l.shared : l.through}" aria-label="${sharedHere ? l.shared : l.through}"><u2-ico icon=group>👥</u2-ico></button>` : ""}
        ${task.repeat ? html`<button type=button class="u2-unstyle -repeat" data-act=edit data-field=repeat title="${often[task.repeat] ?? task.repeat}" aria-label="${often[task.repeat] ?? task.repeat}"><u2-ico icon=repeat>↻</u2-ico></button>` : ""}
        ${from.has(task.id) ? html`<button type=button class="u2-unstyle -start" data-act=edit data-field=start><small>${from.get(task.id)}</small></button>` : due(task, above)}
        <button type=button data-act=add title="${l.add}" aria-label="${l.add}">+</button>
        <button type=button data-act=edit>${l.details}</button>
      </span>`}
    </div>
    ${parted ? html`<ul>${items(task.id, task.due && !task.done ? task : above, sharedAbove || sharedHere)}</ul>` : ""}
  </li>`;
  });

  const waits = shown.some((task) => task.usr_id === me && !task.done), hello = who.get(me) ?? "";
  const intro = !guest || !head ? "" : html`${head.description ? html`<p class=-gist>${gist(head.description)}</p>` : ""}
  <p class=-intro>${await t`Hello ${hello}.`} ${waits
    ? await t`What is marked “For you” waits for you: open it, write your answer in, and press “Done”.`
    : await t`Nothing waits for you at the moment.`} ${progress.has(head.id) ? html`<small>(${progress.get(head.id)})</small>` : ""}</p>`;
  const fresh = await (guest ? t`New task or question` : t`New task`);
  return html.async`${head ? html`<h2 class=-head>${head.title} ${guest ? "" : progress.get(head.id)}</h2>` : ""}${intro}
  ${shown.length ? html`<ul class=-tree>${items(top, head?.due && !head.done ? head : undefined, !!head && sharedIds.has(head.id))}</ul>` : html.async`<p>${filtered ? t`Nothing found.` : t`Nothing to do.`}</p>`}
  ${filtered || root && !head ? "" : html.async`<form class=-new>
    <input name=title required autocomplete=off placeholder="${fresh}" aria-label="${fresh}">
    <button>${t`Add`}</button>
  </form>`}
  ${guest ? html.async`<label class=-show><input type=checkbox${showDone ? html` checked` : ""}> ${t`Completed`}</label>` : ""}
  <template class=-groups>${groups.map((g) => html`<label><input type=checkbox name=${g.id}> ${g.name}</label>`)}</template>`;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => ctx.req.appPath === PATH ? linkPage(ctx, NAME, { render, list }) : undefined, { signal });
}

/** The page's own: a new task, titled as the page, for the block to show what goes below it. */
async function api(node: Node, input: { create?: boolean }) {
  if (await node.access() < 2) throw new AccessError();
  if (!input.create) return;
  const page = await node.page(), title = htmlToText(String(await page.showTitle())) || "-";
  const id = await add(node.app, getCtx().userId, { title });
  if (id) await node.settings.task(id);
  return { id };
}

const settingsSchema = { properties: {
  task: { type: "integer", minimum: 0, default: 0, description: "Show only the tasks below this one, under its title; 0 for all of one's tasks" },
} };

export const cms = {
  node: {
    access: 2,
    render,
    parts: { list, people },
    api,
    settingsSchema,
    widget: "pub/widget.js",
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

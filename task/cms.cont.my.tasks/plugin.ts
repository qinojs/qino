import { AccessError, getCtx, html, sql } from "@qino/qino";
import { htmlToText } from "@qino/qino/messaging";
import { add, duration, level, person, tasks } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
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
 * One's own tasks and the ones shared with one's groups, as a tree: for no one else's eyes. `vars.done` shows the done ones too.
 * With the setting `task`, only the tasks below that one, under its title: a page for it. It grants nothing: who may
 * not see that task sees nothing.
 */
async function render(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  if (!ctx.userId) return html.async`<div class=u2-width><p>${t`Please sign in to see your tasks.`}</p></div>`;
  u2.assets(ctx, ["el/ico/ico.js", "el/ico/ico.css", "el/rte/rte.css", "class/unstyle/unstyle.css"]);
  const root = Number(node.settings.task() ?? 0) || 0;
  // the list a part of its own: shown anew, a dialog over it stays
  return html.async`<div class=u2-width${vars?.done === true ? html` data-done` : ""}${root ? html` data-root=${root}` : ""}>
  <div cms-part=list>${list(node, { ctx, vars })}</div>
</div>`;
}

/** The tasks, the form for a new one and what goes with them: `vars.done` shows the done ones too. */
async function list(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  if (!ctx.userId) return html``;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const { db } = node.app, me = ctx.userId;
  const showDone = vars?.done === true, root = Number(node.settings.task() ?? 0) || 0;
  const [open, done, under] = await Promise.all([
    tasks(node.app, me), showDone ? tasks(node.app, me, { done: true }) : [],
    root ? db.col`WITH RECURSIVE sub(id) AS (SELECT id FROM task WHERE parent_id = ${root}
      UNION ALL SELECT task.id FROM task JOIN sub ON task.parent_id = sub.id) SELECT id FROM sub` : [],
  ]);
  // the open ones first, among their siblings too; below the task the block is set to, if it is
  const all = [...open, ...done], head = root ? all.find((task) => task.id === root) : undefined, kept = new Set(under.map(Number));
  const shown = root ? head ? all.filter((task) => kept.has(task.id)) : [] : all;
  const ids = [...shown, ...head ? [head] : []].map((task) => task.id), others = [...new Set(shown.map((task) => task.usr_id))].filter((id) => id && id !== me);
  const inIds = sql.join(ids.map((id) => sql`${id}`), ",");
  const [shared, names, groups, below] = await Promise.all([
    ids.length ? db.col`SELECT DISTINCT task_id FROM task_access WHERE task_id IN (${inIds})` : [],
    others.length ? db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", others)}` : [],
    db.query`SELECT id, name FROM grp WHERE id IN (SELECT grp_id FROM usr_grp WHERE usr_id = ${me}) ORDER BY name, id`,
    // how many tasks stand below each one, at any depth, and how many of them are done
    ids.length ? db.query<{ id: number; n: number; done: number }>`WITH RECURSIVE sub (above, id, done) AS (
        SELECT parent_id, id, done FROM task WHERE parent_id IN (${inIds})
        UNION ALL SELECT sub.above, task.id, task.done FROM task JOIN sub ON task.parent_id = sub.id
      ) SELECT above AS id, COUNT(*) AS n, SUM(CASE WHEN done > 0 THEN 1 ELSE 0 END) AS done FROM sub GROUP BY above` : [],
  ]);
  const progress = new Map(await Promise.all(below.map(async (r) => {
    const id = Number(r.id), done = Number(r.done), n = Number(r.n);
    const title = await t`${done} of ${n} done`;
    return [id, id === root
      ? html`<small title="${title}">${done} / ${n}</small>`
      : html`<progress class=-progress value=${done} max=${n} title="${title}"></progress>`] as const;
  })));
  const sharedIds = new Set(shared.map(Number));
  const who = new Map(names.map((u) => [Number(u.id), person(u).name]));

  const l = {
    done: await t`Done`, title: await t`Title`, due: await t`Due`, shared: await t`Shared`, through: await t`Shared with a task above`,
    add: await t`Add a task below`, overdue: await t`Overdue`, late: await t`Due after the task above`, responsible: await t`Responsible`, estimate: await t`Estimate`, description: await t`Description`, details: await t`Details`, nobody: await t`No one responsible`,
  };
  // how a priority shows: as many marks as its level, named on hover
  const levels = [await t`Low`, await t`Medium`, await t`High`];
  const priority = await Promise.all(levels.map((name) => t`Priority: ${name}`));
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
  // `sharedAbove`: a task above is shared, and so this one with it
  const items = (parent: number, above?: Task, sharedAbove = false): HtmlString[] => (children.get(parent) ?? []).map((task: Task) => html`<li data-id=${task.id} data-repeat="${task.repeat}"${task.done ? html` class=-done` : ""}>
    <div class=-row>
      <span class=-check><input type=checkbox aria-label="${l.done}"${task.done ? html` checked` : ""}>${progress.get(task.id)}</span>
      ${mark(task)}
      <textarea class=-title rows=1 required aria-label="${l.title}">${task.title}</textarea>
      <span class=-side>
        ${task.description ? html`<button type=button class="u2-unstyle -noted" data-act=note aria-expanded=false title="${gist(task.description)}" aria-label="${l.description}"><u2-ico icon=notes>≡</u2-ico></button>` : ""}
        ${task.estimate ? html`<button type=button class="u2-unstyle -estimate" data-act=edit data-field=estimate title="${l.estimate}"><small>${estimate(task.estimate)}</small></button>` : ""}
        ${task.usr_id === me ? "" : html`<button type=button class="u2-unstyle -who" data-act=edit data-field=usr_id title="${l.responsible}"><small>${task.usr_id ? who.get(task.usr_id) : l.nobody}</small></button>`}
        ${sharedIds.has(task.id) || sharedAbove ? html`<button type=button class="u2-unstyle -shared${sharedIds.has(task.id) ? "" : " -through"}" data-act=edit data-field=shared title="${sharedIds.has(task.id) ? l.shared : l.through}" aria-label="${sharedIds.has(task.id) ? l.shared : l.through}"><u2-ico icon=group>👥</u2-ico></button>` : ""}
        ${task.repeat ? html`<button type=button class="u2-unstyle -repeat" data-act=edit data-field=repeat title="${often[task.repeat] ?? task.repeat}" aria-label="${often[task.repeat] ?? task.repeat}"><u2-ico icon=repeat>↻</u2-ico></button>` : ""}
        ${due(task, above)}
        <button type=button data-act=add title="${l.add}" aria-label="${l.add}">+</button>
        <button type=button data-act=edit>${l.details}</button>
      </span>
    </div>
    ${children.has(task.id) ? html`<ul>${items(task.id, task.due && !task.done ? task : above, sharedAbove || sharedIds.has(task.id))}</ul>` : ""}
  </li>`);

  return html.async`${head ? html`<h2 class=-head>${head.title} ${progress.get(head.id)}</h2>` : ""}
  ${shown.length ? html`<ul class=-tree>${items(top, head?.due && !head.done ? head : undefined, !!head && sharedIds.has(head.id))}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
  ${root && !head ? "" : html.async`<form class=-new>
    <input name=title required autocomplete=off placeholder="${t`New task`}" aria-label="${t`New task`}">
    <button>${t`Add`}</button>
  </form>`}
  <label class=-show><input type=checkbox${showDone ? html` checked` : ""}> ${t`Show done tasks`}</label>
  <template class=-groups>${groups.map((g) => html`<label><input type=checkbox name=${g.id}> ${g.name}</label>`)}</template>`;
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
    parts: { list },
    api,
    settingsSchema,
    widget: "pub/widget.js",
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

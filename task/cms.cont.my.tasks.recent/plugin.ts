import { html, sql, unixTime } from "@qino/qino";
import { duration, level, person, recent } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Recent } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks.recent";
/** How many it shows unless set otherwise. */
const MAX = 10;

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the list." },
    max: { type: "integer", minimum: 1, maximum: 100, default: MAX, description: "At most this many lines; what one user changed about a task, or alike about several, around the same time is one." },
  },
};

/** Changes this close, in seconds, are one line. */
const TOGETHER = 600;

/** The changes by line: those one user made to a task around the same time together. */
function lines(changes: Recent[]): Recent[][] {
  const list: Recent[][] = [];
  for (const one of changes) {
    const same = list.findLast(([a]) => a.task_id === one.task_id); // not past a change by someone else
    if (same && same[0].usr_id === one.usr_id && same.at(-1)!.time - one.time <= TOGETHER) same.push(one);
    else list.push([one]);
  }
  return list;
}

/** From so many tasks on, the same done to them is one line. */
const SERIES = 3;

type Line = { changes: Recent[]; what: string; fresh: boolean };

/** The lines, those telling the same by one user around the same time together; what was done or deleted stays on its own. */
function series(list: Line[]): Line[][] {
  const groups: Line[][] = [];
  for (const one of list) {
    const [{ usr_id, time }] = one.changes;
    const same = groups.findLast(([a]) => a.changes[0].usr_id === usr_id && a.what === one.what && a.fresh === one.fresh);
    const alone = one.changes.some(({ field }) => field === "done" || field === "deleted");
    if (!alone && same && same.at(-1)!.changes[0].time - time <= TOGETHER) same.push(one);
    else groups.push([one]);
  }
  return groups.flatMap((group) => group.length < SERIES ? group.map((one) => [one]) : [group])
    .sort(([a], [b]) => b.changes[0].time - a.changes[0].time);
}

/** Away this long, in seconds, one's next look is another visit. */
const AWAY = 1800;
/** How often, in seconds, a visit going on is noted at most. */
const NOTED = 300;

/** When the last visit before this one ended, 0 if there was none; notes this one in the background. */
function lastVisit(ctx: Ctx): number {
  const seen = ctx.settings[NAME].seen, now = unixTime();
  const { at = 0, since = 0 } = (seen() ?? {}) as { at?: number; since?: number };
  if (now - at < NOTED) return since;
  const last = now - at > AWAY ? at : since;
  Promise.resolve(seen({ at: now, since: last })).catch((e: unknown) => console.warn(NAME, e));
  return last;
}

/** u2's color of an icon; the others stay in that of the text. */
const COLORS: Record<string, string> = { add_circle: "blue", check_circle: "green", replay: "orange", delete: "red", restore_from_trash: "orange" };

/** A change as its icon, named by its words; those that tell a value stay beside it. */
async function sign(icon: string, fallback: string, words: Promise<string>, value = false): Promise<HtmlString> {
  const text = await words, color = COLORS[icon] ? html` style="color:var(--${COLORS[icon]})"` : "";
  return value
    ? html`<u2-ico inline icon=${icon}${color} aria-hidden=true>${fallback}</u2-ico> <small>${text}</small>`
    : html`<u2-ico inline icon=${icon}${color} role=img title="${text}" aria-label="${text}">${fallback}</u2-ico>`;
}

/** What last changed about the tasks the signed-in user sees: what, from what to what, when and by whom; for no one else's eyes. */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  const head = html`<h2>${String(node.settings.title() || "") || await t`Recently`}</h2>`;
  if (!ctx.userId) return html.async`<section data-out>${head}<p>${t`Sign in to see your tasks.`}</p></section>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  u2.assets(ctx, ["el/ico/ico.js", "el/ico/ico.css", "el/time/time.js", "class/unstyle/unstyle.css"]);
  const max = Number(node.settings.max()) || MAX;
  const last = lastVisit(ctx);
  const list = lines(await recent(node.app, ctx.userId, max * 10)); // a series takes many
  const ids = [...new Set(list.flat().flatMap((one) => [one.usr_id, ...one.field === "usr_id" ? [Number(one.old), Number(one.new)] : []]))].filter(Boolean);
  const names = new Map((ids.length ? await node.app.db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", ids)}` : [])
    .map((u) => [Number(u.id), person(u).name]));

  const lasts = new Intl.DurationFormat(ctx.lang, { style: "short" });
  const levels = ["–", await t`low`, await t`medium`, await t`high`];
  const day = (due: string) => !due ? "–" : Temporal.PlainDateTime.from(due.replace(/z$/i, ""))
    .toLocaleString(ctx.lang, { day: "numeric", month: "short", ...due.includes("T") && { hour: "numeric", minute: "2-digit" } as const });
  const tell: Record<string, (old: string, now: string) => Promise<HtmlString>> = {
    added: () => sign("add_circle", "+", t`New`),
    title: (old) => sign("edit", "✎", t`Renamed, was “${old}”`, true),
    description: () => sign("notes", "≡", t`Description changed`),
    answer: async (_, now) => html`<br>${await sign("reply", "↩", t`Answer`)} <small>${now || "–"}</small>`,
    start: (old, now) => sign("start", "↦", t`From: ${day(old)} → ${day(now)}`, true),
    due: (old, now) => sign("event", "📅", t`Due: ${day(old)} → ${day(now)}`, true),
    repeat: () => sign("repeat", "↻", t`Repeat changed`),
    priority: (old, now) => sign("flag", "⚑", t`Priority: ${levels[level(Number(old))]} → ${levels[level(Number(now))]}`, true),
    estimate: (old, now) => sign("schedule", "◷", t`Estimate: ${old ? lasts.format(duration(Number(old))) : "–"} → ${now ? lasts.format(duration(Number(now))) : "–"}`, true),
    usr_id: (old, now) => sign("person", "👤", t`Responsible: ${names.get(Number(old)) ?? "–"} → ${names.get(Number(now)) ?? "–"}`, true),
    parent_id: () => sign("drive_file_move", "→", t`Moved`),
    dependencies: () => sign("hourglass_empty", "⏳", t`Dependencies changed`),
    done: (_, now) => now.length > 1 ? sign("check_circle", "✓", t`Done, again ${day(now)}`, true) : now ? sign("check_circle", "✓", t`Done`) : sign("replay", "↺", t`Reopened`),
    deleted: (_, now) => now ? sign("delete", "✕", t`Deleted`) : sign("restore_from_trash", "↶", t`Restored`),
  };
  const again = await t`Restore`;
  const undo = html`<button type=button class=u2-unstyle title="${again}" aria-label="${again}"><u2-ico inline icon=restore_from_trash>↶</u2-ico></button>`;
  const told = await Promise.all(list.map(async (changes) => {
    const [answers, others] = [true, false].map((is) => changes.toReversed().filter((one) => (one.field === "answer") === is));
    const what = await Promise.all([...others, ...answers].map((one) => tell[one.field]?.(one.old, one.new))); // an answer is on a line of its own, below
    return { changes, what: what.filter(Boolean).join(" "), fresh: changes[0].time > last };
  }));
  const by = ({ usr_id, time }: Recent) => html`<small>${names.get(usr_id)} ${u2.el.time(time)}</small>`;
  const row = ({ changes, what }: Line, alone = true) => {
    const [{ task_id, title, deleted, noted }] = changes;
    const gone = !!deleted && changes.some((one) => one.field === "deleted" && one.new);
    const text = html`${deleted ? html`<s>${title}</s>` : title} ${html.raw(what)} `;
    return html`<li data-id=${task_id}>
      ${noted && !deleted ? html`<details><summary>${text}</summary></details>` : html`<span>${text}${gone ? undo : ""}</span>`}
      ${alone ? by(changes[0]) : ""}
    </li>`;
  };
  const groups = series(told).slice(0, max);
  const rows = await Promise.all(groups.map(async (group) => group.length === 1 ? row(group[0]) : html`<li>
      <details><summary>${await t`${group.length} tasks`} ${html.raw(group[0].what)} </summary><ul>${group.map((one) => row(one, false))}</ul></details>
      ${by(group[0].changes[0])}
    </li>`));
  // what others did since the last visit is above the line, one's own is no news
  if (last && groups.some(([{ changes, fresh }]) => fresh && changes[0].usr_id !== ctx.userId))
    rows.splice(groups.filter(([{ fresh }]) => fresh).length, 0, html`<li><small style="color:var(--blue)">↑ ${await t`New since your last visit`} ${u2.el.time(last)}</small></li>`);
  return html.async`<section>
    ${head}
    ${rows.length ? html`<ul>${rows}</ul>` : html.async`<p>${t`Nothing yet.`}</p>`}
  </section>`;
}

export const cms = {
  node: {
    access: 2,
    render,
    settingsSchema,
    js: ["pub/main.js"],
  },
};

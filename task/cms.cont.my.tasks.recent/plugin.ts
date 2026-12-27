import { html, sql } from "@qino/qino";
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
    max: { type: "integer", minimum: 1, maximum: 100, default: MAX, description: "At most this many lines; what one user changed about a task around the same time is one." },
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
  const list = lines(await recent(node.app, ctx.userId, max * 4)).slice(0, max);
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
  const rows = await Promise.all(list.map(async (changes) => {
    const [{ task_id, usr_id, time, title, deleted, noted }] = changes;
    const what = await Promise.all(changes.toReversed().map((one) => tell[one.field]?.(one.old, one.new)));
    const gone = !!deleted && changes.some((one) => one.field === "deleted" && one.new);
    const text = html`${deleted ? html`<s>${title}</s>` : title} ${what.filter(Boolean).map((one) => html`${one} `)}`;
    return html`<li data-id=${task_id}>
      ${noted && !deleted ? html`<details><summary>${text}</summary></details>` : html`<span>${text}${gone ? undo : ""}</span>`}
      <small>${names.get(usr_id)} ${u2.el.time(time)}</small>
    </li>`;
  }));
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

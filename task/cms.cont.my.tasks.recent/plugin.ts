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

/** What last changed about the tasks the signed-in user sees: what, from what to what, when and by whom; for no one else's eyes. */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  const head = html`<h2>${String(node.settings.title() || "") || await t`Recently`}</h2>`;
  if (!ctx.userId) return html.async`<section data-out>${head}<p>${t`Sign in to see your tasks.`}</p></section>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  u2.assets(ctx, ["el/time/time.js"]);
  const max = Number(node.settings.max()) || MAX;
  const list = lines(await recent(node.app, ctx.userId, max * 4)).slice(0, max);
  const ids = [...new Set(list.flat().flatMap((one) => [one.usr_id, ...one.field === "usr_id" ? [Number(one.old), Number(one.new)] : []]))].filter(Boolean);
  const names = new Map((ids.length ? await node.app.db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", ids)}` : [])
    .map((u) => [Number(u.id), person(u).name]));

  const lasts = new Intl.DurationFormat(ctx.lang, { style: "short" });
  const levels = ["–", await t`low`, await t`medium`, await t`high`];
  const day = (due: string) => !due ? "–" : Temporal.PlainDateTime.from(due.replace(/z$/i, ""))
    .toLocaleString(ctx.lang, { day: "numeric", month: "short", ...due.includes("T") && { hour: "numeric", minute: "2-digit" } as const });
  const tell: Record<string, (old: string, now: string) => Promise<string>> = {
    added: () => t`New`,
    title: (old) => t`Renamed, was “${old}”`,
    description: () => t`Description changed`,
    start: (old, now) => t`From: ${day(old)} → ${day(now)}`,
    due: (old, now) => t`Due: ${day(old)} → ${day(now)}`,
    repeat: () => t`Repeat changed`,
    priority: (old, now) => t`Priority: ${levels[level(Number(old))]} → ${levels[level(Number(now))]}`,
    estimate: (old, now) => t`Estimate: ${old ? lasts.format(duration(Number(old))) : "–"} → ${now ? lasts.format(duration(Number(now))) : "–"}`,
    usr_id: (old, now) => t`Responsible: ${names.get(Number(old)) ?? "–"} → ${names.get(Number(now)) ?? "–"}`,
    parent_id: () => t`Moved`,
    dependencies: () => t`Dependencies changed`,
    done: (_, now) => now.length > 1 ? t`Done, again ${day(now)}` : now ? t`Done` : t`Reopened`,
    deleted: (_, now) => now ? t`Deleted` : t`Restored`,
  };
  const again = await t`Restore`;
  const rows = await Promise.all(list.map(async (changes) => {
    const [{ task_id, usr_id, time, title, deleted, noted }] = changes;
    const what = await Promise.all(changes.toReversed().map((one) => tell[one.field]?.(one.old, one.new)));
    const gone = !!deleted && changes.some((one) => one.field === "deleted" && one.new);
    const text = html`${deleted ? html`<s>${title}</s>` : title} <small>${what.filter(Boolean).join(" · ")}</small>`;
    return html`<li data-id=${task_id}>
      ${noted && !deleted ? html`<details><summary>${text}</summary></details>` : html`<span>${text}</span>`}
      <small>${names.get(usr_id)} ${u2.el.time(time)}</small>
      ${gone ? html`<button type=button>${again}</button>` : ""}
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

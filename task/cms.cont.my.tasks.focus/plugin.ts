import { html, unixTime } from "@qino/qino";
import * as u2 from "@qino/qino/u2";
import { duration, level, rests, tasks, urgency } from "@qino/qino/task";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks.focus";
/** How many tasks it shows unless set otherwise. */
const MAX = 20;
/** For how long a task counts as new, in seconds. */
const NEW = 6 * 3600;

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the list." },
    url: { type: "string", description: "Where the heading links to: a page, e.g. one with all tasks, or an address.", "x-html": { type: "qgcms-page" } },
    max: { type: "integer", minimum: 1, default: MAX, description: "At most this many tasks." },
  },
};

/** Whether a task is one to focus on: one's own, not blocked by another nor to start later, with nothing open below it (then those are). Further reasons join here. */
const focus = (task: Task, me: number, parents: Set<number>) => task.usr_id === me && !task.blocked && !rests(task) && !parents.has(task.id);

/** The signed-in user's tasks most in need of attention, by `urgency()`; for no one else's eyes. Plain markup, no styles. */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  const title = String(node.settings.title() || "") || await t`Tasks`;
  const link: { target?: string } = {}, url = await node.cms.url(String(node.settings.url() ?? ""), link);
  const head = html`<h2>${url ? html`<a href="${url}"${link.target === "_blank" ? html` target=_blank rel=noopener` : ""}>${title}</a>` : title}</h2>`;
  if (!ctx.userId) return html.async`<section data-out>${head}<p>${t`Sign in to see your tasks.`}</p></section>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  u2.assets(ctx, ["class/badge/badge.css"]);

  const now = Temporal.Now.plainDateISO().toString(); // the server's day, as the calendar
  const date = new Intl.DateTimeFormat(ctx.lang, { day: "numeric", month: "short" });
  const late = await t`Overdue`, fresh = await t`new`, since = unixTime() - NEW;
  const lasts = new Intl.DurationFormat(ctx.lang, { style: "short" });
  // a priority as many marks as its level, named on hover
  const priority = await Promise.all([t`Low`, t`Medium`, t`High`].map((name) => t`Priority: ${name}`));
  const all = await tasks(node.app, ctx.userId, { just: true }), byId = new Map(all.map((task) => [task.id, task]));
  const parents = new Set(all.filter((task) => !task.done).map((task) => task.parent_id));
  const list = all.filter((task) => focus(task, ctx.userId, parents)).map((task) => [urgency(task, byId), task] as const)
    .sort(([a], [b]) => b - a).slice(0, Number(node.settings.max()) || MAX);
  const rows = list.map(([, task]) => {
    const above = byId.get(task.parent_id), marks = level(task.priority);
    const day = task.due.slice(0, 10), over = !!day && day < now;
    const text = html`${above ? html`<small class=-parent>${above.title}</small> ` : ""}${task.created > since ? html`<small class=u2-badge>${fresh}</small> ` : ""}${marks ? html`<abbr class=-priority title="${priority[marks - 1]}">${"!".repeat(marks)}</abbr> ` : ""}${task.done ? html`<s>${task.title}</s>` : task.title}`;
    return html`<li data-id=${task.id}${task.done ? html` class=-leaving` : over ? html` class=-late` : ""}>
      <input type=checkbox aria-label="${task.title}"${task.done ? html` checked` : task.ask ? html` data-ask="${task.ask}"` : ""}>
      ${task.description || task.ask ? html`<details><summary>${text}</summary></details>` : html`<span>${text}</span>`}
      ${task.estimate ? html`<time class=-estimate datetime=PT${task.estimate}M>${lasts.format(duration(task.estimate))}</time>` : ""}
      ${day ? html`<time datetime="${task.due}"${over ? html` title="${late}"` : ""}>${date.format(new Date(`${day}T12:00:00`))}</time>` : ""}
    </li>`;
  });
  return html.async`<section>
    ${head}
    ${rows.length ? html`<ul>${rows}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
  </section>`;
}

export const cms = {
  node: {
    access: 2,
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

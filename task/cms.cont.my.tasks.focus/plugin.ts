import { html } from "@qino/qino";
import { tasks } from "@qino/qino/task";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks.focus";
/** How many tasks it shows unless set otherwise. */
const MAX = 20;

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the list." },
    url: { type: "string", description: "Where the heading links to: a page, e.g. one with all tasks, or an address.", "x-html": { type: "qgcms-page" } },
    max: { type: "integer", minimum: 1, default: MAX, description: "At most this many tasks." },
  },
};

/** Whether a task is one to focus on: one's own. Further reasons join here. */
const focus = (task: Task, me: number) => task.usr_id === me;

/** The signed-in user's tasks most in need of attention: the due first, then the oldest; for no one else's eyes. Plain markup, no styles. */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  const title = String(node.settings.title() || "") || await t`Tasks`;
  const link: { target?: string } = {}, url = await node.cms.url(String(node.settings.url() ?? ""), link);
  const head = html`<h2>${url ? html`<a href=${url}${link.target === "_blank" ? html` target=_blank rel=noopener` : ""}>${title}</a>` : title}</h2>`;
  if (!ctx.userId) return html.async`<section>${head}<p>${t`Sign in to see your tasks.`}</p></section>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");

  const today = Temporal.Now.plainDateISO(); // the server's day, as the calendar
  const now = today.toString();
  const date = new Intl.DateTimeFormat(ctx.lang, { day: "numeric", month: "short" });
  const late = await t`Overdue`;
  const list = (await tasks(node.app, ctx.userId)).filter((task) => focus(task, ctx.userId)).slice(0, Number(node.settings.max()) || MAX);
  const rows = list.map((task) => {
    const day = task.due.slice(0, 10), over = !!day && day < now;
    return html`<li data-id=${task.id}${over ? html` class=-late` : ""}>
      <label><input type=checkbox> ${task.title}</label>
      ${day ? html`<time datetime=${task.due}${over ? html` title="${late}"` : ""}>${date.format(new Date(`${day}T12:00:00`))}</time>` : ""}
    </li>`;
  });
  return html.async`<section>
    ${head}
    ${rows.length ? html`<ul>${rows}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
  </section>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    js: ["pub/main.js"],
  },
};

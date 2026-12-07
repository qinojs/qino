import { html } from "@qino/qino";
import { tasks } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const NAME = "cms.cont.dashboard.task";

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the tile." },
    url: { type: "string", description: "Where the heading links to: a page, e.g. one with all tasks, or an address.", "x-html": { type: "qgcms-page" } },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  u2.assets(ctx, ["class/card/card.css"]);
  const title = String(node.settings.title() || "") || await t`Tasks`;
  const link: { target?: string } = {}, url = await node.cms.url(String(node.settings.url() ?? ""), link);
  const head = html`<header class=-head>${url ? html`<a href=${url}${link.target === "_blank" ? html` target=_blank rel=noopener` : ""}>${title}</a>` : title}</header>`;
  // one's own tasks: for no one else's eyes
  if (!ctx.userId) return html.async`<article class=u2-card>${head}<p>${t`Sign in to see your tasks.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");

  const today = Temporal.Now.plainDateISO().toString(); // the server's day, as the calendar tile
  const date = new Intl.DateTimeFormat(ctx.lang, { day: "numeric", month: "short" });
  const rows = (await tasks(node.app, ctx.userId)).map((task) => {
    const day = task.due.slice(0, 10);
    return html`<li data-id=${task.id} class=${day && day < today ? "-late" : ""}>
      <label><input type=checkbox> <span class=-title>${task.title}</span></label>
      ${day ? html`<time datetime=${task.due}>${date.format(new Date(`${day}T12:00:00`))}</time>` : ""}
    </li>`;
  });
  return html.async`<article class=u2-card>
    ${head}
    <div class=-body>
      ${rows.length ? html`<ul>${rows}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
      <form><input name=title required autocomplete=off placeholder="${t`New task`}" aria-label="${t`New task`}"></form>
    </div>
  </article>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

import { html, sql } from "@qino/qino";
import { person, recent } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks.recent";
/** How many it shows unless set otherwise. */
const MAX = 10;

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the list." },
    max: { type: "integer", minimum: 1, maximum: 100, default: MAX, description: "At most this many tasks." },
  },
};

/** What last happened to a task. */
const what = (task: Task) =>
  task.deleted ? "deleted" : task.done && task.done >= task.changed ? "done" : task.changed > task.created ? "changed" : "added";

/** The tasks the signed-in user sees that changed last, each once, with what happened, when and by whom; for no one else's eyes. */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  const head = html`<h2>${String(node.settings.title() || "") || await t`Recently`}</h2>`;
  if (!ctx.userId) return html.async`<section data-out>${head}<p>${t`Sign in to see your tasks.`}</p></section>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  u2.assets(ctx, ["el/time/time.js"]);
  const list = await recent(node.app, ctx.userId, Number(node.settings.max()) || MAX);
  const ids = [...new Set(list.map((task) => Number(task.changed_by)))].filter(Boolean);
  const names = new Map((ids.length ? await node.app.db.query`SELECT id, username, given_name, family_name FROM usr WHERE ${sql.in("id", ids)}` : [])
    .map((u) => [Number(u.id), person(u).name]));
  const l = { added: await t`New`, changed: await t`Changed`, done: await t`Done`, deleted: await t`Deleted`, restore: await t`Restore` };
  const rows = list.map((task) => {
    const state = what(task), text = html`${l[state]}: ${state === "deleted" ? html`<s>${task.title}</s>` : task.title}`;
    return html`<li data-id=${task.id} class=-${state}>
      ${task.description && state !== "deleted" ? html`<details><summary>${text}</summary></details>` : html`<span>${text}</span>`}
      <small>${names.get(Number(task.changed_by))} ${u2.el.time(task.changed)}</small>
      ${state === "deleted" ? html`<button type=button>${l.restore}</button>` : ""}
    </li>`;
  });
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

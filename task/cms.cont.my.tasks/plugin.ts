import { html, sql } from "@qino/qino";
import { person, tasks } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Task } from "@qino/qino/task";

const NAME = "cms.cont.my.tasks";

/** One's own tasks and the ones shared with one's groups, as a tree: for no one else's eyes. `vars.done` shows the done ones too. */
async function render(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  if (!ctx.userId) return html.async`<div class=u2-width><p>${t`Please sign in to see your tasks.`}</p></div>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  u2.assets(ctx, ["el/menubutton/menubutton.css", "el/menubutton/menubutton.js"]);

  const { db } = node.app, me = ctx.userId;
  const showDone = vars?.done === true;
  // the open ones first, among their siblings too
  const list = [...await tasks(node.app, me), ...showDone ? await tasks(node.app, me, { done: true }) : []];
  const ids = list.map((task) => task.id), others = [...new Set(list.map((task) => task.usr_id))].filter((id) => id && id !== me);
  const [shared, names, groups] = await Promise.all([
    ids.length ? db.col`SELECT DISTINCT task_id FROM task_access WHERE task_id IN (${sql.join(ids.map((id) => sql`${id}`), ",")})` : [],
    others.length ? db.query`SELECT id, username, given_name, family_name FROM usr WHERE id IN (${sql.join(others.map((id) => sql`${id}`), ",")})` : [],
    db.query`SELECT id, name FROM grp WHERE id IN (SELECT grp_id FROM usr_grp WHERE usr_id = ${me}) ORDER BY name, id`,
  ]);
  const sharedIds = new Set(shared.map(Number));
  const who = new Map(names.map((u) => [Number(u.id), person(u).name]));

  const l = {
    done: await t`Done`, title: await t`Title`, due: await t`Due`, shared: await t`Shared`, more: await t`More`,
    add: await t`Add a task below`, assign: await t`Assign…`, move: await t`Move…`, share: await t`Share…`, remove: await t`Delete`,
    nobody: await t`No one responsible`, repeat: await t`Repeat…`,
  };
  const often: Record<string, string> = {
    "FREQ=DAILY": await t`Daily`, "FREQ=WEEKLY": await t`Weekly`, "FREQ=MONTHLY": await t`Monthly`, "FREQ=YEARLY": await t`Yearly`,
  };
  // a task whose parent isn't in the list (done and hidden, or not shared) stands at the top
  const known = new Set(ids), below = Map.groupBy(list, (task) => known.has(task.parent_id) ? task.parent_id : 0);
  const items = (parent: number): HtmlString[] => (below.get(parent) ?? []).map((task: Task) => html`<li data-id=${task.id} data-usr=${task.usr_id} data-repeat="${task.repeat ?? ""}"${task.done ? html` class=-done` : ""}>
    <div class=-row>
      <input type=checkbox aria-label="${l.done}"${task.done ? html` checked` : ""}>
      <input class=-title value="${task.title}" required aria-label="${l.title}">
      ${task.usr_id === me ? "" : html`<span class=-who>${task.usr_id ? who.get(task.usr_id) ?? "" : l.nobody}</span>`}
      ${task.repeat ? html`<span class=-repeat title="${task.repeat}">↻ ${often[task.repeat] ?? task.repeat}</span>` : ""}
      ${sharedIds.has(task.id) ? html`<span class=u2-badge>${l.shared}</span>` : ""}
      <input class=-due type=date value="${task.due.slice(0, 10)}" aria-label="${l.due}">
      <u2-menubutton>
        <button type=button aria-label="${l.more}">⋯</button>
        <menu>
          <li><button type=button data-act=add>${l.add}</button>
          <li><button type=button data-act=assign>${l.assign}</button>
          <li><button type=button data-act=move>${l.move}</button>
          <li><button type=button data-act=repeat>${l.repeat}</button>
          ${groups.length ? html`<li><button type=button data-act=share>${l.share}</button>` : ""}
          <li><button type=button data-act=remove>${l.remove}</button>
        </menu>
      </u2-menubutton>
    </div>
    ${below.has(task.id) ? html`<ul>${items(task.id)}</ul>` : ""}
  </li>`);

  return html.async`<div class=u2-width${showDone ? html` data-done` : ""}>
  ${list.length ? html`<ul class=-tree>${items(0)}</ul>` : html.async`<p>${t`Nothing to do.`}</p>`}
  <form class=-new>
    <input name=title required autocomplete=off placeholder="${t`New task`}" aria-label="${t`New task`}">
    <button>${t`Add`}</button>
  </form>
  <label class=-show><input type=checkbox${showDone ? html` checked` : ""}> ${t`Show done tasks`}</label>
  <template class=-groups>${groups.map((g) => html`<label><input type=checkbox name=${g.id}> ${g.name}</label>`)}</template>
</div>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

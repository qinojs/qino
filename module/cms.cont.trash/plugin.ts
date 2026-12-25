import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  u2.assets(ctx, ["class/card/card.css", "class/flex/flex.css", "class/table/table.css"]);
  const app   = node.app;
  const trashNode = await node.cms.nodeByPath(["system", "trash"]);
  if (!trashNode) return html`<div>No trash page (system/trash)</div>`;
  const items     = (await trashNode.children({ type: "*", access: 2 })).values();

  const [noTitle, deleted, by, from, moduleLabel, restore, remove] = await Promise.all([
    app.t`(no title)`, app.t`Deleted`, app.t`By`, app.t`From`, app.t`Module`, app.t`Restore`, app.t`Delete permanently`,
  ]);
  const cards = (await Promise.all([...items].map(async (page) => {
    if (await node.in(page)) return;
    const id          = page.id;
    const deletedTime = Number(page.settings.__deleted.time());
    const deletedBy   = page.settings.__deleted.by();
    const deletedFrom = Number(page.settings.__deleted.from());
    const [title, fromTitle] = await Promise.all([
      page.title().then((t) => t.string()),
      deletedFrom ? node.cms.node(deletedFrom).then((n) => n.title()).then((t) => t.string()) : "",
    ]);
    const module      = page.vs.module;
    return html`
<div class="u2-card -item" data-id="${id}" data-url="${ctx.req.appUrl}?cmspid=${id}">
  <strong>${title || noTitle}</strong>
  <div style="padding-block:0">
    <table class="u2-table -NoSideGaps" style="--u2-Gap:.2rem;">
      ${deletedTime ? html`<tr><th>${deleted}<td>${u2.el.time(deletedTime)}` : ""}
      ${deletedBy   ? html`<tr><th>${by}<td>${deletedBy}` : ""}
      ${fromTitle   ? html`<tr><th>${from}<td>${fromTitle}` : ""}
      ${module      ? html`<tr><th>${moduleLabel}<td>${module}` : ""}
      <tr><th>ID<td>${id}
    </table>
  </div>
  <div class=-foot>
    <button class=-restore>${restore}</button>
    <button class=-remove u2-confirm>${remove}</button>
  </div>
</div>`;
  }))).filter(Boolean);

  if (!cards.length) return html.async`<div><p>${app.t`The trash is empty.`}</p></div>`;

  return html.async`
<div>
  <div class=-toolbar>
    <button class=-removeAll u2-confirm>${app.t`Empty trash`}</button>
  </div>
  <div class="-list u2-flex">${cards}</div>
  <dialog class=-preview><iframe></iframe></dialog>
</div>`;
}

export const cms = {
  node: {
    access: 2,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
  },
};

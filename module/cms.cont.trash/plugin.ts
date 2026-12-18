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
    const timeHtml    = deletedTime ? u2.el.time(deletedTime) : "";
    const module      = page.vs.module;
    const previewUrl  = ctx.req.appUrl + "?cmspid=" + id;
    return html`
<div class="u2-card -item" data-id="${id}" data-url="${previewUrl}">
  <strong>${title || "(no title)"}</strong>
  <div style="padding-block:0">
    <table class="u2-table -NoSideGaps" style="--u2-Gap:.2rem;">
      ${deletedTime ? html`<tr><th>Deleted<td>${timeHtml}` : ""}
      ${deletedBy   ? html`<tr><th>By<td>${deletedBy}` : ""}
      ${fromTitle   ? html`<tr><th>From<td>${fromTitle}` : ""}
      ${module      ? html`<tr><th>Module<td>${module}` : ""}
      <tr><th>ID<td>${id}
    </table>
  </div>
  <div class=-foot>
    <button class=-restore>Restore</button>
    <button class=-remove u2-confirm>Delete permanently</button>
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

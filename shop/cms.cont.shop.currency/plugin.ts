import { html } from "@qino/qino";
import { cart, country, currencies, currencyFor, shopT } from "@qino/qino/cms.shop";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Nothing to choose from with one currency. */
async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const app = node.app, t = shopT(app);
  const ids = await currencies(app);
  if (ids.length < 2) return html`<div hidden></div>`;
  const order = await cart(ctx, false);
  const active = (await order?.currencyRow() ?? await currencyFor(app, await country(app)))?.$id;
  return html.async`<label><span class=-label>${t`Currency`}:</span>
  <select>${ids.map((id) => html`<option ${id === active ? "selected" : ""}>${id}`)}</select>
</label>`;
}

export const cms = { node: { access: 2, render, js: ["../cms.shop/pub/shop.js", "pub/main.js"] } };

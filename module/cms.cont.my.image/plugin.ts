import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render } };

/** A user's image: saved as soon as one is chosen. */
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.image");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  return html.async`<div>
  <figure data-image hidden>
    <img alt="" width=160 height=160>
    <button type=button data-remove>${t`Remove image`}</button>
  </figure>
  <label>${t`Image`} <input type=file accept="image/*" data-upload></label>
  <output class=-msg></output>
</div>`;
}

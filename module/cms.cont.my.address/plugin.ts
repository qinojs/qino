import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render } };

/** A user's postal address; the browser fills and saves it. */
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.address");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["class/stack/stack.css"]);
  return html.async`<form class=u2-stack>
  <u2-fields>
    ${t`Street`} <input name=streetAddress autocomplete=street-address>
    ${t`Postal code`} <input name=postalCode autocomplete=postal-code size=8>
    ${t`Place`} <input name=addressLocality autocomplete=address-level2>
    ${t`Region`} <input name=addressRegion autocomplete=address-level1>
    ${t`Country`} <input name=addressCountry autocomplete=country maxlength=2 size=3 placeholder=CH>
  </u2-fields>
  <div><button>${t`Save`}</button> <output class=-msg></output></div>
</form>`;
}

import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render } };

// The codes exist in one response and nowhere else, so they are fetched, never rendered.
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.backup_codes");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  return html.async`<div>
  <div data-state>${t`Loading…`}</div>
  <div data-codes hidden></div>
  <button type=button data-generate></button>
  <output class=-msg></output>
</div>`;
}

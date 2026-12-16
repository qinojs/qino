import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import api from "./nodeApi.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render, api } };

/** A user's credit: the balance per currency and what moved. */
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t;
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["el/time/time.js"]);
  return html.async`<div>
  <div data-credit>${t`Loading…`}</div>
  <output class=-msg></output>
</div>`;
}

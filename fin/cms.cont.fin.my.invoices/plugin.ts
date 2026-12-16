import { html } from "@qino/qino";

import api from "./nodeApi.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render, api } };

/** A user's invoices: each as PDF, what is open paid from here. */
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t;
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  return html.async`<div>
  <div data-invoices>${t`Loading…`}</div>
  <output class=-msg></output>
</div>`;
}

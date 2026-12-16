import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    single: { type: "boolean", description: "Only the main email address: a new one replaces it once verified." },
  },
};

export const cms = { node: { access: 2, js: ["pub/main.js"], render, settingsSchema } };

function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.emails");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["el/time/time.js", "class/stack/stack.css"]);
  const single = !!node.settings.single();
  return html.async`<div ${single ? "data-single" : ""}>
  <div data-emails>${t`Loading…`}</div>
  <form class=u2-stack data-add>
    <u2-fields>
      ${t`Email address`} <input type=email name=address placeholder="name@example.com" required>
    </u2-fields>
    <div><button>${single ? t`Set email address` : t`Add email address`}</button></div>
  </form>
  <output class=-msg></output>
</div>`;
}

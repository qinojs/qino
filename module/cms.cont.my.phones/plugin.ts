import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    single: { type: "boolean", description: "Only the main phone number: a new one replaces it once verified." },
  },
};

export const cms = { node: { access: 2, js: ["pub/main.js"], render, settingsSchema } };

function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.phones");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["el/time/time.js", "class/stack/stack.css"]);
  const single = !!node.settings.single();
  return html.async`<div ${single ? "data-single" : ""}>
  <div data-phones>${t`Loading…`}</div>
  <form class=u2-stack data-add>
    <u2-fields>
      ${t`Phone number`} <input type=tel name=number placeholder="+41 79 123 45 67" required>
    </u2-fields>
    <div><button>${single ? t`Set phone number` : t`Add phone number`}</button></div>
  </form>
  <output class=-msg></output>
</div>`;
}

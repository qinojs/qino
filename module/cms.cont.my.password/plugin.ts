import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render } };

// The username field lets password managers file the new password under the right account.
function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.my.password");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["class/stack/stack.css"]);
  return html.async`<form method=post class=u2-stack>
  <input type=text name=username autocomplete=username value="${ctx.user.username}" hidden>
  <u2-fields>
    ${t`New password`} <input type=password name=pw autocomplete=new-password minlength=8 required>
  </u2-fields>
  <div><button>${t`Change password`}</button> <output class=-msg></output></div>
</form>`;
}

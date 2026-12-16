import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";
import { providers } from "@qino/qino/auth.oauth";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const cms = { node: { access: 2, js: ["pub/main.js"], render } };

// Connecting redirects to the provider, so plain links; only the list is fetched.
async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const app = node.app;
  const t = app.t.in("cms.cont.my.oauth");
  if (!ctx.user) return html.async`<p>${t`Please sign in.`}</p>`;
  u2.assets(ctx, ["el/time/time.js"]);

  const returnTo = ctx.req.url.pathname + ctx.req.url.search;
  const label = await t`Connect`;
  const offers = (await providers(app)).map((p) => {
    const href = ctx.req.appUrl + "oauth/start/" + encodeURIComponent(p.name) + "?return_to=" + encodeURIComponent(returnTo);
    return html`<a href="${href}" data-connect="${p.name}">${label + " " + p.name}</a>`;
  });

  return html.async`<div>
  <div data-links>${t`Loading…`}</div>
  <div data-offers>${offers.length ? html.join(offers, "\n") : html.async`<em>${t`No login providers configured.`}</em>`}</div>
  <output class=-msg></output>
</div>`;
}

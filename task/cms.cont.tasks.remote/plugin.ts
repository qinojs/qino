import { html } from "@qino/qino";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    link: { type: "string", description: "The link to a task of another site, made there in its details. Every signed-in user who sees this page can edit that task and the ones below it." },
  },
};

/**
 * A task of another site and the ones below it, to work on: its page behind the link, in a frame. The tasks stay
 * there, nothing is copied. For signed-in users only, as the link in the markup is all it takes to edit them.
 */
async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const t = node.app.t.in("cms.cont.tasks.remote"), url = URL.parse(String(node.settings.link() ?? "").trim());
  if (!ctx.userId) return html.async`<div class=u2-width><p>${t`Please sign in to see the tasks.`}</p></div>`;
  if (!url || !/^https?:$/.test(url.protocol)) return html.async`<div class=u2-width><p>${t`Set the link to a task of another site in the settings.`}</p></div>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  ctx.res.csp["frame-src"][url.origin] = true;
  return html.async`<div class=u2-width><iframe src="${url.href}" title="${t`Tasks`}" referrerpolicy=no-referrer allow=clipboard-write></iframe></div>`;
}

export const cms = {
  node: {
    access: 2,
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

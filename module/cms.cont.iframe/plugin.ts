import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const HEIGHT = "30rem";

const settingsSchema = {
  properties: {
    url: { type: "string", description: "Address of the page to show. It has to allow being embedded." },
    "min-height": { type: "string", description: `Minimum height as a CSS value, plain numbers are pixels. ${HEIGHT} unless \`ratio\` is set. The frame grows with its page where page and browser support it.` },
    ratio: { type: "string", enum: ["", "16/9", "4/3", "1/1", "9/16"], default: "", description: "Width to height, for content that scales, like a player or a map." },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { settings } = node;
  const url = URL.parse(String(settings.url() ?? "").trim());
  if (!url?.protocol.startsWith("http")) {
    return html.async`<div>${await node.edit() ? html.async`<p>${node.app.t.in("cms.cont.iframe")`Set the address of the page to show in the settings of this content.`}</p>` : ""}</div>`;
  }
  ctx.res.csp["frame-src"][url.origin] = true;
  const ratio = settings.ratio();
  const height = String(settings["min-height"]() ?? "").trim() || (ratio ? "0" : HEIGHT);
  const title = (await node.showTitle()).plain() || url.hostname;

  return html`<div style="--height:${/^\d+$/.test(height) ? height + "px" : height};--ratio:${ratio || "auto"}">
  <iframe src="${url.href}" title="${title}" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture; web-share" loading=lazy referrerpolicy=strict-origin-when-cross-origin></iframe>
</div>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
    widget: "pub/widget.js",
    settingsSchema,
  },
};

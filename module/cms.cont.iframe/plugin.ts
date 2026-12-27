import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const HEIGHT = "30rem";

const settingsSchema = {
  properties: {
    url: { type: "string", description: "Address of the page to show. It has to allow being embedded." },
    "min-height": { type: "string", description: `Minimum height as a CSS value, plain numbers are pixels. ${HEIGHT} unless \`ratio\` is set. The frame grows with its page where page and browser support it.` },
    "max-height": { type: "string", description: "Maximum height, like `min-height`, which wins over it. For a frame with `ratio` or one that grows." },
    "max-width": { type: "string", description: "Maximum width, like `min-height`. Empty for the full width." },
    ratio: { type: "string", enum: ["", "16/9", "4/3", "1/1", "9/16"], default: "", description: "Width to height, for content that scales, like a player or a map." },
  },
};

/** A CSS value, plain numbers are pixels. */
const size = (value: unknown, empty: string) => {
  const text = String(value ?? "").trim() || empty;
  return /^\d+$/.test(text) ? text + "px" : text;
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { settings } = node;
  const address = String(settings.url() ?? "").trim();
  const url = URL.parse(address) ?? URL.parse("https://" + address);
  if (!url || !/^https?:$/.test(url.protocol)) {
    return html.async`<div>${await node.edit() ? html.async`<p>${node.app.t.in("cms.cont.iframe")`Set the address of the page to show in the settings of this content.`}</p>` : ""}</div>`;
  }
  ctx.res.csp["frame-src"][url.origin] = true;
  const ratio = settings.ratio();
  const style = `--min-height:${size(settings["min-height"](), ratio ? "0" : HEIGHT)};--max-height:${size(settings["max-height"](), "none")};--max-width:${size(settings["max-width"](), "none")};--ratio:${ratio || "auto"}`;
  const title = (await node.showTitle()).plain() || url.hostname;

  return html`<div style="${style}">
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

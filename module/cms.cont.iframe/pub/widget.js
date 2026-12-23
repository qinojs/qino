/* Panel widget: the address, or the embed code a provider offers, and the size. */
import { html } from "@qino/pub/html.js";
import { api } from "@qino/pub/api.js";
import { t as translate } from "@qino/pub/t.js";

import { bindSettings } from "@qino/m/cms/pub/js/cms.js";

const t = translate.in("cms.cont.iframe");

export const lazy = true;
export const css = `
.-iframe {
  display:grid; gap:calc(var(--rem) * 1.2);
  & [setting=url] { display:block; width:100%; box-sizing:border-box; }
  & [setting=min-height] { width:6em; }
}`;

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const settings = await ref.settings.get({}, { signal }) ?? {};

  await widget.html`<div class=-iframe>
    <label>${t`Address or embed code`}<input setting=url value="${settings.url}" placeholder="https://…"></label>
    <label>${t`Format`}
      <select setting=ratio>${["", "16/9", "4/3", "1/1", "9/16"].map((ratio) => html.async`<option value="${ratio}" ${ratio === (settings.ratio ?? "") ? "selected" : ""}>${ratio.replace("/", ":") || t`By height`}`)}</select>
    </label>
    <label>${t`Minimum height`} <input setting=min-height value="${settings["min-height"]}" placeholder=30rem></label>
  </div>`;

  // before the settings are bound, so they save the address and not the code
  widget.on("input", "[setting=url]", (input) => {
    const frame = new DOMParser().parseFromString(input.value, "text/html").querySelector("iframe");
    if (!frame) return;
    input.value = frame.src;
    if (!/^\d+(px)?$/.test(frame.height)) return;
    const height = widget.querySelector("[setting=min-height]");
    height.value = parseInt(frame.height);
    height.dispatchEvent(new Event("input", { bubbles: true }));
  });
  bindSettings(widget, ref);
}

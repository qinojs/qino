import { html } from "@qino/qino";

import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    language: { type: "string", default: "ts", description: "Language identifier (e.g. ts, js, html, css, sql, bash, json)." },
    filename: { type: "string", default: "", description: "Optional filename shown in the code header." },
    code: { type: "string", default: "", description: "Code snippet content." },
  },
};

async function render(node: Node) {
  const lang = String(node.settings.language() || "text").replace(/[^a-z0-9_+-]/gi, "");
  const filename = String(node.settings.filename() || "").trim();
  const code = String(node.settings.code() || "");

  if (!code && !await node.edit()) return html``;

  return html.async`<figure class="wp-code u2-width">
    <figcaption class=-bar>
      <span>${filename || lang}</span>
      <button type=button class=-copy>${node.app.t.in("cms.cont.wp.code")`Copy`}</button>
    </figcaption>
    <u2-code trim language="${lang}">${code}</u2-code>
  </figure>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

import { html } from "@qino/qino";
import { WRITE } from "@qino/qino/cms";
import { renderTemplateFile } from "@qino/qino/cms.templateParser";
import { editorUrl } from "@qino/qino/fileEditor";

import { codeFiles } from "./codeFiles.ts";
import { nodeApi } from "./api.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export const api = nodeApi(name);

async function render(node: Node) {
  const code = codeFiles(node);
  const edit = await node.edit();
  if (edit) await code.create();
  await code.addAssets();
  const out = await renderTemplateFile(code.src, node) ?? "<div></div>";
  // empty, as a new block is (its examples are comments): invisible unless it says how to fill it
  if (!edit || !/^\s*<div[^>]*>\s*<\/div>\s*$/.test(out)) return out;
  const t = node.app.t.in(name);
  const url = await node.access() >= WRITE ? editorUrl(code.src) : undefined;
  return html.async`<div><u2-alert open>${t`This HTML block is empty.`}
    ${url ? html.async`<a href="${url}" target=_blank>${t`Edit HTML`}</a>
    <small>${t`It shows here once saved and the page is reloaded.`}</small>` : ""}</u2-alert></div>`;
}

/** The node's files for the panel, for editors. Each url allows editing for this session. */
const panelApi = async (node: Node, vars: Record<string, unknown>) => {
  if (vars.do !== "getFileEditorLinks" || await node.access() < WRITE) return [];
  const files = codeFiles(node);
  await files.create();
  return (["src", "css", "js"] as const)
    .map((key) => ({ key: key === "src" ? "html" : key, name: files[key].split("/").pop()!, url: editorUrl(files[key]) })).filter((f) => f.url);
};

export const cms = {
  node: {
    render,
    widget: "pub/widget.js",
    api: panelApi,
  },
};

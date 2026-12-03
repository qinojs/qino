import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { importWxr } from "../wp.import/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "WordPress Import / Export", de: "WordPress Import / Export" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t } = node.app;
  let notice = "";
  if (vars.run_import && typeof vars.xml === "string" && vars.xml.trim()) {
    const res = await importWxr(node.app, vars.xml, {
      parentPageId: Number(vars.parent_id) || 1,
      lang: String(vars.lang || ctx.lang),
    });
    notice = `Imported ${res.imported} page(s), ${res.terms} term link(s), and ${res.comments} comment(s).`;
  }

  return html.async`<div class=wp-split>
    <div class="u2-card -main">
      <div class=-head>${t`Import WordPress WXR (XML)`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Parent page ID`} <input type=number name=parent_id value=1 min=1></label>
        <label>${t`Language`} <input name=lang value="${ctx.lang}" size=4></label>
        <label>${t`Upload .xml file`} <input type=file accept=".xml,text/xml,application/xml" onchange="this.files[0]?.text().then(t => this.form.xml.value = t)"></label>
        <label>WXR XML <textarea name=xml rows=10 required placeholder="<rss>...</rss>"></textarea></label>
        <div class=wp-form-actions><button name=run_import value=1>${t`Run Import`}</button></div>
      </form>
    </div>

    <div class="u2-card -side">
      <div class=-head>${t`Export Qino Pages`}</div>
      <p><small>${t`Download all CMS pages, titles, URLs, and schedule timestamps as a portable JSON file.`}</small></p>
      <p><a href="${ctx.req.appUrl}api/wp.import/export" download="qino-pages.json"><button type=button>${t`Download JSON Export`}</button></a></p>
    </div>
  </div>`;
}

export const cms = { node: { render } };

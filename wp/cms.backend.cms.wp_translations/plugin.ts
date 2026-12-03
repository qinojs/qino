import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { sitePages } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

const CHECK_SVG = html.raw(`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#00a32a" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg>`);
const MISS_SVG = html.raw(`<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#8c8f94" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>`);

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Translation Matrix", de: "Übersetzungs-Matrix" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { t } = node.app;
  const langs = node.app.languages.all;
  const pages = await sitePages(node.app, 150);

  const rows = [];
  for (const p of pages) {
    const titleObj = await p.title();
    const cells = await Promise.all(langs.map(async (lang) => {
      const val = String(await titleObj.lang(lang).get()).trim();
      const url = await p.url(lang);
      return html`<td><a href="${url}?cms_editmode=1" title="${val || "Missing translation"}">${val ? CHECK_SVG : MISS_SVG}</a>`;
    }));
    const label = (await p.showTitle(ctx.lang)).plain() || p.vs.name || `#${p.id}`;
    rows.push(html`<tr><td><b>${label}</b> <small>#${p.id}</small>${cells}</tr>`);
  }

  return html.async`<div class=u2-card>
    <div class=-head>${t`Page Translation Matrix`} (${pages.length} ${t`pages`} × ${langs.length} ${t`languages`})</div>
    <table class=u2-table>
      <thead><tr><th>${t`Page`}${langs.map((l) => html`<th>${l.toUpperCase()}`)}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  return html.async`<div class=-body><b>${app.languages.all.length}</b> ${app.t`languages`} (${app.languages.all.join(", ")})</div>`;
}

export const cms = { node: { render } };

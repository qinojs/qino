import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";

import { sitePages } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

const CHECK_SVG = html.raw(`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#00a32a" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg>`);
const MISS_SVG = html.raw(`<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#8c8f94" stroke-width="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>`);

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Translation Matrix", de: "Übersetzungs-Matrix" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t } = node.app;
  const langs = node.app.languages.all;
  let notice = "";

  if (vars.save_trans && vars.page_id && typeof vars.lang === "string" && langs.includes(vars.lang)) {
    const pid = Number(vars.page_id);
    const target = await cmsOf(node.app).node(pid);
    const val = String(vars.title_val ?? "").trim();
    if (target.exists() && val) {
      await target.title(vars.lang, val);
      notice = `Saved ${vars.lang.toUpperCase()} title for page #${pid}.`;
    }
  }

  const filter = String(ctx.req.query.show ?? "all");
  const pages = await sitePages(node.app, 150);

  const langCounts = new Map<string, number>(langs.map((l) => [l, 0]));
  let missingPages = 0;
  const rows = [];

  for (const p of pages) {
    const titleObj = await p.title();
    const values = await Promise.all(langs.map(async (lang) => ({
      lang,
      val: String(await titleObj.lang(lang).get()).trim(),
      url: await p.url(lang),
    })));

    let hasMissing = false;
    for (const v of values) {
      if (v.val) langCounts.set(v.lang, (langCounts.get(v.lang) ?? 0) + 1);
      else hasMissing = true;
    }
    if (hasMissing) missingPages++;
    if (filter === "missing" && !hasMissing) continue;

    const label = (await p.showTitle(ctx.lang)).plain() || p.vs.name || `#${p.id}`;
    const cells = values.map((v) => html.async`<td>
      <div style="display:flex;align-items:center;gap:.4rem">
        ${v.val ? CHECK_SVG : MISS_SVG}
        ${v.val
          ? html.async`<a href="${v.url}?cms_editmode=1" title="${t`Edit page in`} ${v.lang.toUpperCase()}">${v.val}</a>`
          : html.async`<form method=post style="display:inline-flex;gap:.25rem;align-items:center">${node.cms.formFields(node)}
              <input type=hidden name=page_id value="${p.id}">
              <input type=hidden name=lang value="${v.lang}">
              <input name=title_val size=16 placeholder="${v.lang.toUpperCase()} title…" required>
              <button name=save_trans value=1>${t`Save`}</button>
            </form>`}
      </div>`);

    rows.push(html.async`<tr><td><b>${label}</b> <small>#${p.id}</small>${cells}</tr>`);
  }

  const tabs = ([
    ["all", "All", pages.length],
    ["missing", "Missing Translations", missingPages],
  ] as const).map(([key, label, n]) =>
    html`<a href="?show=${key}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const langHeaders = langs.map((l) => {
    const done = langCounts.get(l) ?? 0;
    const pct = pages.length ? Math.round((done / pages.length) * 100) : 100;
    return html`<th>${l.toUpperCase()} <small style="font-weight:400;opacity:.75">(${pct}%)</small>`;
  });

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`Page Translation Matrix`} (${pages.length} ${t`pages`} × ${langs.length} ${t`languages`})</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar><nav class=wp-tabs>${tabs}</nav></div>
    <table class=u2-table>
      <thead><tr><th>${t`Page`}${langHeaders}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  return html.async`<div class=-body><b>${app.languages.all.length}</b> ${app.t`languages`} (${app.languages.all.join(", ")})</div>`;
}

export const cms = { node: { render } };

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
  const t = node.app.t.in(name);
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
  const search = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const pageNo = Math.max(1, Number(ctx.req.query.p) || 1);
  const perPage = 25;
  const pages = await sitePages(node.app, 500);

  const langCounts = new Map<string, number>(langs.map((l) => [l, 0]));
  let missingPages = 0;
  const scanned = await Promise.all(pages.map(async (p) => {
    const [titleObj, labelObj] = await Promise.all([p.title(), p.showTitle(ctx.lang)]);
    const values = await Promise.all(langs.map(async (lang) => ({
      lang,
      val: String(await titleObj.lang(lang).get()).trim(),
    })));
    const label = String(labelObj.plain() || p.vs.name || `#${p.id}`);
    return { p, label, values };
  }));

  const matched = [];
  for (const item of scanned) {
    let hasMissing = false;
    for (const v of item.values) {
      if (v.val) langCounts.set(v.lang, (langCounts.get(v.lang) ?? 0) + 1);
      else hasMissing = true;
    }
    if (hasMissing) missingPages++;
    if (filter === "missing" && !hasMissing) continue;
    if (search && !`${item.label} ${item.values.map((v) => v.val).join(" ")}`.toLowerCase().includes(search)) continue;
    matched.push(item);
  }

  const totalPages = Math.max(1, Math.ceil(matched.length / perPage));
  const curPage = Math.min(pageNo, totalPages);
  const visible = await Promise.all(
    matched.slice((curPage - 1) * perPage, curPage * perPage).map(async (item) => ({
      ...item,
      values: await Promise.all(item.values.map(async (v) => ({ ...v, url: v.val ? await item.p.url(v.lang) : "" }))),
    })),
  );

  const rows = visible.map(({ p, label, values }) => {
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

    return html.async`<tr><td><b>${label}</b> <small>#${p.id}</small>${cells}</tr>`;
  });

  const tabs = ([
    ["all", "All", pages.length],
    ["missing", "Missing Translations", missingPages],
  ] as const).map(([key, label, n]) =>
    html`<a href="?show=${key}${search ? `&q=${encodeURIComponent(search)}` : ""}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const langHeaders = langs.map((l) => {
    const done = langCounts.get(l) ?? 0;
    const pct = pages.length ? Math.round((done / pages.length) * 100) : 100;
    return html`<th>${l.toUpperCase()} <small style="font-weight:400;opacity:.75">(${pct}%)</small>`;
  });

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`Page Translation Matrix`} (${pages.length} ${t`pages`} × ${langs.length} ${t`languages`})</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar>
      <nav class=wp-tabs>${tabs}</nav>
      <form method=get>
        <input type=hidden name=show value="${filter}">
        <input type=search name=q value="${ctx.req.query.q ?? ""}" placeholder="${t`Search pages`}…">
        <button>${t`Search`}</button>
      </form>
    </div>
    <table class=u2-table>
      <thead><tr><th>${t`Page`}${langHeaders}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${totalPages > 1 ? html.async`<div class=wp-toolbar style="padding:.65rem 1rem;margin:0">
      <small>${t`Page`} ${curPage} / ${totalPages} (${matched.length})</small>
      <div style="display:flex;gap:.5rem">
        ${curPage > 1 ? html`<a href="?show=${filter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage - 1}">← Previous</a>` : ""}
        ${curPage < totalPages ? html`<a href="?show=${filter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage + 1}">Next →</a>` : ""}
      </div>
    </div>` : ""}
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  return html.async`<div class=-body><b>${app.languages.all.length}</b> ${app.t`languages`} (${app.languages.all.join(", ")})</div>`;
}

export const cms = { node: { render } };

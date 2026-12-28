import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { paginate, renderTabs, sitePages } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

const CHECK_SVG = html.raw(`<svg width=14 height=14 viewBox="0 0 24 24" fill=none stroke="#00a32a" stroke-width="2.5"><path d="M20 6 9 17l-5-5"/></svg>`);
const MISS_SVG = html.raw(`<svg width=14 height=14 viewBox="0 0 24 24" fill=none stroke="#8c8f94" stroke-width=2><line x1="5" y1="12" x2="19" y2="12"/></svg>`);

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
    const target = await node.cms.node(pid);
    const val = String(vars.title_val ?? "").trim();
    if (val && target.exists() && await target.access() >= 2) {
      await target.title(vars.lang, val);
      notice = `Saved ${vars.lang.toUpperCase()} title for page #${pid}.`;
    }
  }

  const query = ctx.req.query;
  const filter = query.show ?? "all";
  const search = (query.q ?? "").trim().toLowerCase();
  const [pages, url] = await Promise.all([sitePages(node.app, 500), node.page().then((p) => p.url())]);

  const langCounts = new Map<string, number>(langs.map((l) => [l, 0]));
  let missingPages = 0;
  const scanned = await Promise.all(pages.map(async (p) => {
    const [titleObj, labelObj] = await Promise.all([p.title(), p.showTitle(ctx.lang)]);
    const values = await Promise.all(langs.map(async (lang) => ({
      lang,
      val: (await titleObj.lang(lang).get()).trim(),
    })));
    const label = labelObj.plain() || String(p.vs.name || `#${p.id}`);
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

  const { visible: shown, pager } = paginate(matched, query.p);
  const visible = await Promise.all(
    shown.map(async (item) => ({
      ...item,
      values: await Promise.all(item.values.map(async (v) => ({ ...v, url: v.val ? await item.p.url(v.lang) : "" }))),
    })),
  );

  const fields = node.cms.formFields(node);
  const rows = visible.map(({ p, label, values }) => {
    const cells = values.map((v) => html.async`<td>
      <div style="display:flex;align-items:center;gap:.4rem">
        ${v.val ? CHECK_SVG : MISS_SVG}
        ${v.val
          ? html.async`<a href="${backend.toUrl(v.url, { cms_editmode: 1 })}" title="${t`Edit page in`} ${v.lang.toUpperCase()}">${v.val}</a>`
          : html.async`<form method=post style="display:inline-flex;gap:.25rem;align-items:center">${fields}
              <input type=hidden name=page_id value="${p.id}">
              <input type=hidden name=lang value="${v.lang}">
              <input name=title_val size=16 placeholder="${v.lang.toUpperCase()} title…" required>
              <button name=save_trans value=1>${t`Save`}</button>
            </form>`}
      </div>`);

    return html.async`<tr><td><b>${label}</b> <small>#${p.id}</small>${cells}</tr>`;
  });

  const link = (show: string, p?: number) => backend.toUrl(url, { show, ...search && { q: search }, ...p && { p } });
  const tabs = renderTabs(filter, link, [
    ["all", "All", pages.length],
    ["missing", "Missing Translations", missingPages],
  ]);

  const langHeaders = langs.map((l) => {
    const done = langCounts.get(l) ?? 0;
    const pct = pages.length ? Math.round((done / pages.length) * 100) : 100;
    return html`<th>${l.toUpperCase()} <small style="font-weight:400;opacity:.75">(${pct}%)</small>`;
  });

  return html.async`<div class=u2-card>
    <div class=-head>${t`Page Translation Matrix`} (${pages.length} ${t`pages`} × ${langs.length} ${t`languages`})</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar>
      ${tabs}
      <form method=get>${backend.toFields(url)}
        <input type=hidden name=show value="${filter}">
        <input type=search name=q value="${query.q}" placeholder="${t`Search pages`}…">
        <button>${t`Search`}</button>
      </form>
    </div>
    <table class=u2-table>
      <thead><tr><th>${t`Page`}${langHeaders}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${pager((p) => link(filter, p), t)}
  </div>`;
}

export function backendDashboardWidget(app: App): Promise<HtmlString> {
  const langs = app.languages.all;
  return html.async`<div class=-body><b>${langs.length}</b> ${app.t`languages`} (${langs.join(", ")})</div>`;
}

export const cms = { node: { access: 1, render } };

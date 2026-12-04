import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";
import { text as seoText } from "@qino/qino/cms.seo";

import { sitePages } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "SEO Audit & SERP", de: "SEO-Audit & SERP" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

function scorePage(title: string, desc: string, hasImage: boolean, searchable: boolean) {
  const issues: string[] = [];
  if (title.length < 10 || title.length > 60) issues.push(`Title length ${title.length} (ideal 10–60)`);
  if (!desc) issues.push("Missing meta description");
  else if (desc.length < 60 || desc.length > 160) issues.push(`Description length ${desc.length} (ideal 60–160)`);
  if (!hasImage) issues.push("No share image");
  if (!searchable) issues.push("noindex");

  const level = !searchable ? "muted" : issues.length === 0 ? "good" : issues.length === 1 ? "warn" : "bad";
  return { level, issues };
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const t = node.app.t.in(name);
  let notice = "";

  if (vars.save_seo) {
    const pid = Number(vars.save_seo);
    const target = await cmsOf(node.app).node(pid);
    if (target.exists()) {
      const seoTitle = String(vars.seo_title ?? "").trim();
      const seoDesc = String(vars.seo_desc ?? "").trim();
      if (seoTitle || (await target.texts()).has("_title")) {
        await (await target.text("_title")).lang(ctx.lang).set(seoTitle);
      }
      if (seoDesc || (await target.texts()).has("_description")) {
        await (await target.text("_description")).lang(ctx.lang).set(seoDesc);
      }
      await target.set("searchable", Boolean(vars.seo_searchable));
      notice = `Saved SEO settings for page #${pid}.`;
    }
  }

  const origin = (await node.app.url().catch(() => ctx.req.url.origin + "/")).replace(/\/$/, "");
  const filter = String(ctx.req.query.level ?? "all");
  const search = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const pageNo = Math.max(1, Number(ctx.req.query.p) || 1);
  const perPage = 25;
  const pages = await sitePages(node.app, 500);

  let good = 0, warn = 0, bad = 0, muted = 0;
  const audited = await Promise.all(pages.map(async (p) => {
    const [customTitle, pageTitleObj, desc, img, seoUrl] = await Promise.all([
      seoText(p, "_title"),
      p.showTitle(),
      seoText(p, "_description"),
      p.cms.image(p, { use: "share" }),
      p.urlSeo(ctx.lang),
    ]);
    const pageTitle = String(pageTitleObj.plain() || p.vs.name || `#${p.id}`);
    const title = String(customTitle || pageTitle);
    const searchable = Boolean(p.vs.searchable);
    const { level, issues } = scorePage(title, desc, Boolean(img), searchable);
    return { p, customTitle, pageTitle, title, desc, seoUrl, searchable, level, issues };
  }));

  const matched = [];
  for (const item of audited) {
    if (item.level === "good") good++;
    else if (item.level === "warn") warn++;
    else if (item.level === "bad") bad++;
    else muted++;

    if (filter === "issues" && item.level !== "warn" && item.level !== "bad") continue;
    if (filter === "good" && item.level !== "good") continue;
    if (filter === "muted" && item.level !== "muted") continue;
    if (search && !`${item.title} ${item.seoUrl} ${item.desc}`.toLowerCase().includes(search)) continue;
    matched.push(item);
  }

  const totalPages = Math.max(1, Math.ceil(matched.length / perPage));
  const curPage = Math.min(pageNo, totalPages);
  const visible = await Promise.all(
    matched.slice((curPage - 1) * perPage, curPage * perPage).map(async (item) => ({ ...item, url: await item.p.url() })),
  );

  const rows = [];
  const dialogs = [];
  for (const { p, customTitle, pageTitle, title, desc, url, seoUrl, searchable, level, issues } of visible) {
    const dlgId = `wp-seo-${p.id}`;
    rows.push(html.async`<tr>
      <td style="width:3rem;text-align:center"><span class="wp-dot -${level}" title="${level}"></span>
      <td>
        <div class=wp-serp>
          <div class=-url>${origin}/${seoUrl}</div>
          <a class=-title href="${url}?cms_editmode=1">${title}</a>
          <div class=-desc>${desc || "No meta description set yet."}</div>
        </div>
      <td><small>${issues.join(" · ") || "All checks passed"}</small>
      <td style="white-space:nowrap"><button type=button command=show-modal commandfor="${dlgId}">${t`Edit SEO`}</button>
    </tr>`);

    dialogs.push(html.async`<dialog id="${dlgId}" class=wp-dialog closedby=any aria-labelledby="${dlgId}-t">
      <div class=wp-dialog-head>
        <h1 id="${dlgId}-t">${t`SEO Metadata`} · ${title}</h1>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </div>
      <div class=wp-dialog-body>
        <div class=wp-serp style="margin-bottom:.85rem">
          <div class=-url>${origin}/${seoUrl}</div>
          <div class=-title id="${dlgId}-pt">${title}</div>
          <div class=-desc id="${dlgId}-pd">${desc || "No meta description set yet."}</div>
        </div>
        <form method=post class=wp-form>${node.cms.formFields(node)}
          <label>${t`SEO Title`} <small id="${dlgId}-ct">(${title.length}/60)</small>
            <input name=seo_title value="${customTitle}" placeholder="${pageTitle}" maxlength=120 autofocus oninput="const v=this.value||this.placeholder;document.getElementById('${dlgId}-pt').textContent=v;document.getElementById('${dlgId}-ct').textContent='('+v.length+'/60)'">
          </label>
          <label>${t`Meta Description`} <small id="${dlgId}-cd">(${desc.length}/160)</small>
            <textarea name=seo_desc rows=3 maxlength=300 placeholder="Concise summary for search engines (60–160 chars)…" oninput="const v=this.value;document.getElementById('${dlgId}-pd').textContent=v||'No meta description set yet.';document.getElementById('${dlgId}-cd').textContent='('+v.length+'/160)'">${desc}</textarea>
          </label>
          <label style="display:inline-flex;align-items:center;gap:.4rem">
            <input type=checkbox name=seo_searchable value=1${searchable ? " checked" : ""}> ${t`Allow search indexing`}
          </label>
          <div class=wp-dialog-foot>
            <button type=button class=u2-unstyle command=close commandfor="${dlgId}">${t`Cancel`}</button>
            <button name=save_seo value="${p.id}">${t`Save SEO`}</button>
          </div>
        </form>
      </div>
    </dialog>`);
  }

  const tabs = ([
    ["all", "All", good + warn + bad + muted],
    ["issues", "Needs Work", warn + bad],
    ["good", "Good", good],
    ["muted", "noindex", muted],
  ] as const).map(([key, label, n]) =>
    html`<a href="?level=${key}${search ? `&q=${encodeURIComponent(search)}` : ""}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`SEO Audit & Google SERP Preview`}
      <span style="margin-inline-start:1rem;font-weight:400;font-size:.85em">
        <span class="wp-dot -good"></span> ${good} &nbsp;
        <span class="wp-dot -warn"></span> ${warn} &nbsp;
        <span class="wp-dot -bad"></span> ${bad}
      </span>
    </div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar>
      <nav class=wp-tabs>${tabs}</nav>
      <form method=get>
        <input type=hidden name=level value="${filter}">
        <input type=search name=q value="${ctx.req.query.q ?? ""}" placeholder="${t`Search pages`}…">
        <button>${t`Search`}</button>
      </form>
    </div>
    <table class=u2-table>
      <thead><tr><th>Score<th>${t`SERP Preview`}<th>${t`Recommendations`}<th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${totalPages > 1 ? html.async`<div class=wp-toolbar style="padding:.65rem 1rem;margin:0">
      <small>${t`Page`} ${curPage} / ${totalPages} (${matched.length})</small>
      <div style="display:flex;gap:.5rem">
        ${curPage > 1 ? html`<a href="?level=${filter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage - 1}">← Previous</a>` : ""}
        ${curPage < totalPages ? html`<a href="?level=${filter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage + 1}">Next →</a>` : ""}
      </div>
    </div>` : ""}
    ${dialogs}
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND searchable = ${true}`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`indexable pages`}</div>`;
}

export const cms = { node: { render } };

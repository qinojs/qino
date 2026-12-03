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
  const { t } = node.app;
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
  const pages = await sitePages(node.app, 120);

  let good = 0, warn = 0, bad = 0, muted = 0;
  const rows = [];
  for (const p of pages) {
    const [customTitle, pageTitle, desc, img, url, seoUrl] = await Promise.all([
      seoText(p, "_title"),
      p.showTitle(),
      seoText(p, "_description"),
      p.cms.image(p, { use: "share" }),
      p.url(),
      p.urlSeo(ctx.lang),
    ]);
    const title = String(customTitle || pageTitle.plain() || p.vs.name || `#${p.id}`);
    const searchable = Boolean(p.vs.searchable);
    const { level, issues } = scorePage(title, desc, Boolean(img), searchable);
    if (level === "good") good++;
    else if (level === "warn") warn++;
    else if (level === "bad") bad++;
    else muted++;

    if (filter === "issues" && level !== "warn" && level !== "bad") continue;
    if (filter === "good" && level !== "good") continue;
    if (filter === "muted" && level !== "muted") continue;

    rows.push(html.async`<tr>
      <td style="width:3rem;text-align:center"><span class="wp-dot -${level}" title="${level}"></span>
      <td>
        <div class=wp-serp>
          <div class=-url>${origin}/${seoUrl}</div>
          <a class=-title href="${url}?cms_editmode=1">${title}</a>
          <div class=-desc>${desc || "No meta description set yet."}</div>
        </div>
        <details style="margin-top:.45rem;font-size:.825rem">
          <summary style="cursor:pointer;opacity:.8">${t`Edit SEO metadata`}</summary>
          <form method=post class=wp-form style="padding:.5rem 0 .25rem">${node.cms.formFields(node)}
            <label>${t`SEO Title`} <small>(${title.length}/60)</small>
              <input name=seo_title value="${customTitle}" placeholder="${pageTitle.plain() || title}" maxlength=120>
            </label>
            <label>${t`Meta Description`} <small>(${desc.length}/160)</small>
              <textarea name=seo_desc rows=2 maxlength=300 placeholder="Concise summary for search engines (60–160 chars)…">${desc}</textarea>
            </label>
            <div class=wp-form-actions>
              <label style="display:inline-flex;align-items:center;gap:.35rem;margin-inline-end:auto">
                <input type=checkbox name=seo_searchable value=1${searchable ? " checked" : ""}> ${t`Allow search indexing`}
              </label>
              <button name=save_seo value="${p.id}">${t`Save SEO`}</button>
            </div>
          </form>
        </details>
      <td><small>${issues.join(" · ") || "All checks passed"}</small>
    </tr>`);
  }

  const tabs = ([
    ["all", "All", good + warn + bad + muted],
    ["issues", "Needs Work", warn + bad],
    ["good", "Good", good],
    ["muted", "noindex", muted],
  ] as const).map(([key, label, n]) =>
    html`<a href="?level=${key}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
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
    <div class=wp-toolbar><nav class=wp-tabs>${tabs}</nav></div>
    <table class=u2-table>
      <thead><tr><th>Score<th>${t`SERP Preview`}<th>${t`Recommendations`}</tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM page WHERE type = ${"p"} AND searchable = ${true}`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`indexable pages`}</div>`;
}

export const cms = { node: { render } };

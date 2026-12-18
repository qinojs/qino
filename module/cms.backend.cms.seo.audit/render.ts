import { html } from "@qino/qino";

import { runSiteAudit } from "./audit.ts";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const CHECK_LABELS: Record<string, string> = {
  blockIndexing: "Search engine indexing",
  robots: "robots.txt",
  sitemap: "sitemap.xml",
  coreUrl: "Public base URL (core.url)",
  verification: "Site verification",
  identity: "Structured data (identity.name)",
  indexnow: "IndexNow",
  llms: "llms.txt",
};

const ISSUE_LABELS: Record<string, string> = {
  missing_title: "Missing title",
  short_title: "Title too short (<10)",
  long_title: "Title too long (>60)",
  duplicate_title: "Duplicate title",
  missing_description: "Missing description",
  short_description: "Description too short (<50)",
  long_description: "Description too long (>160)",
  duplicate_description: "Duplicate description",
  missing_share_image: "Missing share image",
};

const OPP_LABELS: Record<string, string> = {
  almost_page_1: "Almost page 1",
  low_ctr: "Low CTR",
  traffic_drop: "Traffic drop",
};

export async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const app = node.app;
  const t = app.t;
  const base = ctx.req.url.origin + ctx.req.appUrl;

  const langs = app.languages.all;
  const reqLang = String(ctx.req.query.lang ?? "").trim();
  const auditLang = langs.includes(reqLang) ? reqLang : ctx.lang;

  const [report, treeSeo, seoNode] = await Promise.all([
    runSiteAudit(app, base, auditLang),
    node.cms.nodeByModule("cms.backend.cms.tree.seo"),
    node.cms.nodeByModule("cms.backend.cms.seo"),
  ]);

  const [treeSeoUrl, seoUrl] = await Promise.all([treeSeo ? treeSeo.url() : "", seoNode ? seoNode.url() : ""]);
  const tr = (s: string) => t([s] as unknown as TemplateStringsArray);
  const langHref = (l: string) => {
    const u = ctx.req.url.toURL();
    u.searchParams.set("lang", l);
    return u.search;
  };

  return html.async`<div class=CmsSeoAudit>
  <div class=-top>

    <div class=u2-card>
      <div class=-head>${t`SEO Score`}</div>
      <div class=-body>
        <div class=-score>
          <strong>${report.score}%</strong>
          <small>${report.pagesChecked} ${t`pages checked`} · ${report.pageIssues.length} ${t`with hints`}${report.noindexPages ? ` · ${report.noindexPages} noindex` : ""}</small>
        </div>
        <div class=-links>
          ${seoUrl ? html.async`<a href="${seoUrl}">${t`SEO settings`}</a>` : ""}
          ${treeSeoUrl ? html.async`<a href="${treeSeoUrl}">${t`Edit titles & descriptions`}</a>` : ""}
        </div>
      </div>
      <table class=u2-table>
        <tbody>
          ${report.checks.map((c) => html.async`<tr>
            <td>${c.ok ? "✓" : c.severity === "error" ? "✕" : "!"}
            <th>${tr(CHECK_LABELS[c.id] ?? c.id)}
            <td><small>${c.detail}</small>`)}
      </table>
    </div>

    <div class=u2-card>
      <div class=-head>${t`Ranking quick wins`}</div>
      ${report.opportunities.length ? html.async`<table class=u2-table>
        <thead><tr>
          <th>${t`Hint`}
          <th>${t`Page`}
          <th class=-num>${t`Impr.`}
          <th class=-num>${t`Pos.`}
        <tbody>
          ${report.opportunities.slice(0, 12).map((o) => {
            const detail = o.kind === "low_ctr"
              ? `CTR ${(o.ctr * 100).toFixed(1)}%`
              : o.kind === "traffic_drop"
              ? `${Math.round(((o.clicks - o.prevClicks) / Math.max(1, o.prevClicks)) * 100)}%`
              : `Pos. ${o.position.toFixed(1)}`;
            return html.async`<tr>
            <td><span class=-tag>${tr(OPP_LABELS[o.kind] ?? o.kind)}</span><br><small>${detail}</small>
            <td>
              <a href="${o.url}" target=_blank>${o.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</a>
              ${o.topQuery ? html`<br><small>${o.topQuery}</small>` : ""}
            <td class=-num>${o.impressions}
            <td class=-num>${o.position.toFixed(1)}`;
          })}
      </table>` : html.async`<div class=-body><small>${t`No quick wins detected yet (sync Google Search Console or Bing Webmaster first).`}</small></div>`}
    </div>

  </div>

  <div class=u2-card>
    <div class=-head>
      ${t`On-page checks`} (${auditLang})
      ${langs.length > 1 ? html`<small>${langs.map((l) => l === auditLang ? html` <strong>${l}</strong>` : html` <a href="${langHref(l)}">${l}</a>`)}</small>` : ""}
    </div>
    ${report.pageIssues.length ? html.async`<table class=u2-table>
      <thead><tr>
        <th>${t`Page`}
        <th>${t`Findings`}
      <tbody>
        ${report.pageIssues.map((p) => html.async`<tr>
          <td><a href="${p.url}" target=_blank>${p.title}</a>
          <td class=-tags>${p.issues.map((i) => html.async`<span class="-tag -${i.severity}">${tr(ISSUE_LABELS[i.code] ?? i.code)}</span>`)}`)}
    </table>` : html.async`<div class=-body><p>✓ ${t`All public pages look great — no on-page SEO issues found.`}</p></div>`}
  </div>
</div>`;
}

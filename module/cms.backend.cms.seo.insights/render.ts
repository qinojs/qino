import { html } from "@qino/qino";

import { runSeoInsights } from "./insights.ts";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

function delta(cur: number, prev: number): HtmlString {
  if (!prev) return html``;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (!pct) return html``;
  return html` <small class="${pct > 0 ? "-up" : "-down"}">${pct > 0 ? `+${pct}%` : `${pct}%`}</small>`;
}

const REF_CAT_LABELS: Record<string, string> = {
  ai: "AI",
  search: "Search",
  social: "Social",
  web: "Web",
};

const BOT_CAT_LABELS: Record<string, string> = {
  search: "Search",
  ai: "AI",
  seo: "SEO",
  bot: "Bot",
};

const NF_KIND_LABELS: Record<string, string> = {
  internal: "Internal link",
  external: "External link",
  direct: "Direct / Bot",
};

export async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const app = node.app;
  const t = app.t;
  const rawDays = Number(ctx.req.query.days);
  const days = rawDays === 7 || rawDays === 90 ? rawDays : 30;

  const [report, redirectsNode] = await Promise.all([
    runSeoInsights(app, { days, host: ctx.req.url.hostname, appUrl: ctx.req.appUrl }),
    node.cms.nodeByModule("cms.backend.cms.redirects"),
  ]);

  const redirectsUrl = redirectsNode ? await redirectsNode.url() : "";

  const tr = (s: string) => t([s] as unknown as TemplateStringsArray);
  const k = report.kpis;

  return html.async`<div class=CmsSeoInsights>

  <div class="u2-card -bar">
    <div class=-switch role=navigation aria-label="${t`Period`}">
      ${[7, 30, 90].map((d) => d === days
        ? html.async`<strong class=-active>${d} d</strong>`
        : html.async`<a href="?days=${d}">${d} d</a>`)}
    </div>
  </div>

  <div class=u2-card>
    <div class=-head>${t`First-party overview`} (${days} d)</div>
    <div class=-body>
      <div class=-kpis>
        <div><small>${t`Page views`}</small><strong>${k.pageViews}${delta(k.pageViews, k.prevPageViews)}</strong></div>
        <div><small>${t`External referrals`}</small><strong>${k.externalVisits}</strong></div>
        <div><small>${t`AI referrals`}</small><strong>${k.aiVisits}</strong></div>
        <div><small>${t`Crawler hits`}</small><strong>${k.botHits}</strong></div>
        <div>
          <small>${t`Relevant 404s`}</small>
          <strong>${k.notFoundHits}</strong>
          ${k.scannerNotFoundHits ? html.async`<small class=-muted>+${k.scannerNotFoundHits} ${t`scanner noise hidden`}</small>` : ""}
        </div>
      </div>
    </div>
  </div>

  <div class=-cols>

    <div class=-col>

      <div class=u2-card>
        <div class=-head>
          ${t`404 & Redirect candidates`}
          ${redirectsUrl ? html.async`<small><a href="${redirectsUrl}">${t`Manage redirects`} ↗</a></small>` : ""}
        </div>
        ${!report.hasErrorReport
          ? html.async`<div class=-body><small>${t`Install error_report to track 404 requests automatically.`}</small></div>`
          : !report.notFound.length
          ? html.async`<div class=-body><p>✓ ${t`No relevant 404 errors in the last ${days} days.`}</p></div>`
          : html.async`<table class=u2-table>
              <thead><tr>
                <th>${t`Path`}
                <th>${t`Source`}
                <th class=-num>${t`Human`}
                <th class=-num>${t`Bot`}
              <tbody>
                ${report.notFound.map((nf) => html.async`<tr>
                  <td>
                    <code>${nf.path}</code>
                    ${nf.topReferer ? html`<br><small class=-muted title="${nf.topReferer}">← ${nf.topReferer.replace(/^https?:\/\//, "").slice(0, 96)}</small>` : ""}
                  <td><span class="-tag -${nf.kind}">${tr(NF_KIND_LABELS[nf.kind] ?? nf.kind)}</span>
                  <td class=-num>${nf.humanHits}
                  <td class=-num>${nf.botHits}`)}
            </table>`}
      </div>

      <div class=u2-card>
        <div class=-head>${t`Top landing pages (from external)`}</div>
        ${report.landingPages.length ? html.async`<table class=u2-table>
          <thead><tr>
            <th>${t`Page`}
            <th>${t`Top source`}
            <th class=-num>${t`Visits`}
          <tbody>
            ${report.landingPages.map((lp) => html`<tr>
              <td><a href="${lp.path}" target=_blank>${lp.path}</a>
              <td><small>${lp.topSource}</small>
              <td class=-num>${lp.visits}`)}
        </table>` : html.async`<div class=-body><small>${t`No external landing page visits logged yet.`}</small></div>`}
      </div>

      ${report.pageErrors.length ? html.async`<div class=u2-card>
        <div class=-head>${t`Technical errors on pages`}</div>
        <table class=u2-table>
          <thead><tr>
            <th>${t`Page`}
            <th>${t`Error`}
            <th class=-num>${t`Hits`}
          <tbody>
            ${report.pageErrors.map((e) => html`<tr>
              <td><code>${e.path}</code>
              <td><small><strong>${e.source}</strong>: ${e.message}</small>
              <td class=-num>${e.hits}`)}
        </table>
      </div>` : ""}

    </div>

    <div class=-col>

      <div class=u2-card>
        <div class=-head>${t`Referrers & AI traffic`}</div>
        ${report.referrers.length ? html.async`<table class=u2-table>
          <thead><tr>
            <th>${t`Domain`}
            <th>${t`Type`}
            <th class=-num>${t`Visits`}
            <th class=-num>${t`Clients`}
          <tbody>
            ${report.referrers.map((r) => html.async`<tr>
              <td>${r.host}
              <td><span class="-tag -${r.category}">${tr(REF_CAT_LABELS[r.category] ?? r.category)}</span>
              <td class=-num>${r.visits}
              <td class=-num>${r.clients}`)}
        </table>` : html.async`<div class=-body><small>${t`No external referrers logged in this period.`}</small></div>`}
      </div>

      <div class=u2-card>
        <div class=-head>${t`Active backlinks`}</div>
        ${report.backlinks.length ? html.async`<table class=u2-table>
          <thead><tr>
            <th>${t`Linking page`}
            <th>${t`Target`}
            <th class=-num>${t`Visits`}
          <tbody>
            ${report.backlinks.map((b) => html`<tr>
              <td><a href="${b.referer}" target=_blank rel="noopener noreferrer" title="${b.referer}">${b.referer.replace(/^https?:\/\//, "").slice(0, 88)}</a>
              <td><code>${b.target}</code>
              <td class=-num>${b.visits}`)}
        </table>` : html.async`<div class=-body><small>${t`No concrete external backlink URLs logged yet.`}</small></div>`}
      </div>

      <div class=u2-card>
        <div class=-head>${t`Crawlers & AI bots`}</div>
        ${report.crawlers.length ? html.async`<table class=u2-table>
          <thead><tr>
            <th>${t`Bot`}
            <th>${t`Type`}
            <th class=-num>${t`Hits`}
            <th class=-num>${t`URLs`}
          <tbody>
            ${report.crawlers.map((c) => html.async`<tr>
              <td>${c.name}
              <td><span class="-tag -${c.category}">${tr(BOT_CAT_LABELS[c.category] ?? c.category)}</span>
              <td class=-num>${c.hits}
              <td class=-num>${c.urls}`)}
        </table>` : html.async`<div class=-body><small>${t`No crawler activity logged in this period.`}</small></div>`}
      </div>

      ${report.utmCampaigns.length ? html.async`<div class=u2-card>
        <div class=-head>${t`UTM campaigns`}</div>
        <table class=u2-table>
          <thead><tr>
            <th>${t`Source / Medium`}
            <th>${t`Campaign`}
            <th class=-num>${t`Visits`}
          <tbody>
            ${report.utmCampaigns.map((u) => html`<tr>
              <td>${u.source}${u.medium ? ` / ${u.medium}` : ""}
              <td><small>${u.campaign || "—"}</small>
              <td class=-num>${u.visits}`)}
        </table>
      </div>` : ""}

    </div>

  </div>

</div>`;
}

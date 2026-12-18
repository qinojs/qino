import { html } from "@qino/qino";
import { breadcrumb, pageTitle, walk } from "@qino/qino/cms.backend.cms.tree";
import { normalizeStatsPath, pageStats, rankingSources, rankingSummary } from "@qino/qino/seo";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { GscSummary, PageStat } from "@qino/qino/seo";

function delta(cur: number, prev: number): HtmlString {
  if (!prev) return html``;
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (!pct) return html``;
  return html` <small class="${pct > 0 ? "-up" : "-down"}">${pct > 0 ? `+${pct}%` : `${pct}%`}</small>`;
}

function sparkline(daily: GscSummary["daily"]): HtmlString {
  if (daily.length < 2) return html``;
  const max = Math.max(1, ...daily.map((d) => d.clicks));
  const w = 240, h = 44;
  const pts = daily.map((d, i) => {
    const x = (i / (daily.length - 1)) * w;
    const y = h - 4 - (d.clicks / max) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return html`<svg class=-spark viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden=true>
    <polyline fill=none stroke=currentColor stroke-width=2 points="${pts}"/>
  </svg>`;
}

function pickSource(raw: unknown, sources: { id: string }[]): string {
  const s = String(raw ?? "").trim();
  if (s && sources.some((src) => src.id === s)) return s;
  return sources.length === 1 ? sources[0].id : "all";
}

export async function listRows(
  node: Node,
  args: { ctx: Ctx; vars?: Record<string, unknown> },
  preloaded?: Map<string, PageStat>,
  sourceOverride?: string,
): Promise<HtmlString> {
  const ctx = args.ctx;
  const source = sourceOverride ?? String(args.vars?.source ?? ctx.req.query.source ?? "all");
  const [stats, rawBase] = await Promise.all([
    preloaded ?? pageStats(node.app, source).catch(() => new Map<string, PageStat>()),
    node.app.settings.core.url,
  ]);
  const baseUrl = String(rawBase ?? "").trim() || (ctx.req.url.origin + ctx.req.appUrl);

  return walk(node, args, async ({ page, lead }) => {
    const [title, seoPath] = await Promise.all([pageTitle(page, ctx.lang), page.urlSeo(ctx.lang)]);
    const stat = stats.get(normalizeStatsPath(ctx.req.appUrl + seoPath));
    const fullUrl = baseUrl.replace(/\/$/, "") + "/" + seoPath.replace(/^\//, "");
    return html.async`<tr>
  ${lead(html.async`<a href="${page.url()}">${title}</a>`)}
  <td class=-num>${stat ? html`${stat.clicks}${delta(stat.clicks, stat.prevClicks)}` : "—"}
  <td class=-num>${stat ? html`${stat.impressions}${delta(stat.impressions, stat.prevImpressions)}` : "—"}
  <td class=-num>${stat ? `${(stat.ctr * 100).toFixed(1)}%` : "—"}
  <td class=-num>${stat ? stat.position.toFixed(1) : "—"}
  <td class=-queries>${stat?.queries.length
    ? stat.queries.map((q) => html`<span class=-q title="${q.clicks} clicks · ${q.impressions} impr. · pos. ${q.position.toFixed(1)}">${q.q}</span>`)
    : "—"}
  <td class=-num><button type=button class=u2-unstyle data-inspect="${fullUrl}" data-source="${source}" title="${fullUrl}" aria-label="${node.app.t`Inspect URL`}">🔍</button>`;
  }, { type: "p", readable: true });
}

export async function renderView(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const app = node.app;
  const t = app.t;

  const [sources, seoNode, auditNode] = await Promise.all([
    rankingSources(app),
    node.cms.nodeByModule("cms.backend.cms.seo"),
    node.cms.nodeByModule("cms.backend.cms.seo.audit"),
  ]);
  const [seoUrl, auditUrl] = await Promise.all([seoNode ? seoNode.url() : "", auditNode ? auditNode.url() : ""]);

  if (!sources.length) {
    return html.async`<div class="u2-card CmsRanking">
      <div class=-head>${t`SEO Ranking`}</div>
      <div class=-body>
        <p>${t`No search engine connected yet (Google Search Console or Bing Webmaster Tools).`}</p>
        ${seoUrl ? html.async`<p><a class=u2-btn href="${seoUrl}">${t`Open SEO settings`}</a></p>` : ""}
      </div>
    </div>`;
  }

  const activeSource = pickSource(vars?.source ?? ctx.req.query.source, sources);
  const [stats, summary] = await Promise.all([
    pageStats(app, activeSource).catch(() => new Map<string, PageStat>()),
    rankingSummary(app, activeSource),
  ]);

  const activeLabel = activeSource === "all"
    ? sources.map((s) => s.label).join(" + ")
    : (sources.find((s) => s.id === activeSource)?.label ?? activeSource);

  const switcher = sources.length > 1
    ? html.async`<div class=-switch role=tablist aria-label="${t`Source`}">
        <button type=button data-switch-source=all class="${activeSource === "all" ? "-active" : ""}">${t`All`}</button>
        ${sources.map((s) => html`<button type=button data-switch-source="${s.id}" class="${activeSource === s.id ? "-active" : ""}">${s.label}</button>`)}
      </div>`
    : "";

  return html.async`<div class=CmsRanking data-active-source="${activeSource}">
  ${switcher}

  ${summary ? html.async`<div class=-summary>

    <div class=u2-card>
      <div class=-head>${t`Overview`} · ${activeLabel} (${summary.days} d) <small data-status aria-live=polite></small></div>
      <div class=-body>
        <div class=-kpis>
          <div><small>${t`Clicks`}</small><strong>${summary.clicks}${delta(summary.clicks, summary.prevClicks)}</strong></div>
          <div><small>${t`Impressions`}</small><strong>${summary.impressions}${delta(summary.impressions, summary.prevImpressions)}</strong></div>
          <div><small>CTR</small><strong>${(summary.ctr * 100).toFixed(1)}%</strong></div>
          <div><small>${t`Avg. pos.`}</small><strong>${summary.position.toFixed(1)}</strong></div>
        </div>
        ${sparkline(summary.daily)}
        <div class=-meta>
          <small>${new Date(summary.updated * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC${summary.backlinks ? html.async` · ${summary.backlinks} ${t`backlinks`}` : ""}</small>
          <button type=button data-sync="${activeSource}">${t`Sync now`}</button>
        </div>
      </div>
    </div>

    <div class=u2-card>
      <div class=-head>${t`Top search queries`}</div>
      ${summary.topQueries.length ? html.async`<table class=u2-table>
        <thead><tr>
          <th>${t`Query`}
          <th class=-num>${t`Clicks`}
          <th class=-num>${t`Impr.`}
          <th class=-num>CTR
          <th class=-num>${t`Pos.`}
        <tbody>
          ${summary.topQueries.slice(0, 10).map((q) => html`<tr>
            <td>${q.q}
            <td class=-num>${q.clicks}
            <td class=-num>${q.impressions}
            <td class=-num>${(q.ctr * 100).toFixed(1)}%
            <td class=-num>${q.position.toFixed(1)}`)}
      </table>` : html.async`<div class=-body><small>${t`No query data yet.`}</small></div>`}
    </div>

    <div class=u2-card>
      <div class=-head>${t`Devices, countries & sitemaps`}</div>
      <div class=-body>
        ${summary.devices.length ? html.async`<div class=-group>
          <small>${t`Devices`}</small>
          <div class=-chips>${summary.devices.map((d) => html`<span class=-q>${d.device.toLowerCase()}: ${d.clicks} (${d.impressions})</span>`)}</div>
        </div>` : ""}
        ${summary.countries.length ? html.async`<div class=-group>
          <small>${t`Countries`}</small>
          <div class=-chips>${summary.countries.slice(0, 8).map((c) => html`<span class=-q>${c.country}: ${c.clicks}</span>`)}</div>
        </div>` : ""}
        ${summary.sitemaps.length ? html.async`<div class=-group>
          <small>${t`Sitemaps`}</small>
          ${summary.sitemaps.map((s) => html`<div class=-sm>
            <code>${s.path}</code>
            <small>${s.submitted} URLs · ${s.errors} err / ${s.warnings} warn${s.lastDownloaded ? ` · ${s.lastDownloaded.slice(0, 10)}` : ""}</small>
          </div>`)}
        </div>` : ""}
        ${!summary.devices.length && !summary.countries.length && !summary.sitemaps.length
          ? html.async`<small>${t`No extra breakdown available for this source.`}</small>` : ""}
      </div>
    </div>

  </div>` : html.async`<div class=u2-card>
    <div class=-head>${t`SEO Ranking`} · ${activeLabel} <small data-status aria-live=polite></small></div>
    <div class=-body>
      <p>${t`Connected, but not synced yet.`}</p>
      <button type=button data-sync="${activeSource}">${t`Sync now`}</button>
    </div>
  </div>`}

  <div class=u2-card>
    <div class=-head>
      ${t`Pages`} (${ctx.lang})
      <small>
        ${seoUrl ? html.async`<a href="${seoUrl}">${t`SEO settings`}</a>` : ""}
        ${seoUrl && auditUrl ? " · " : ""}
        ${auditUrl ? html.async`<a href="${auditUrl}">${t`SEO Audit`}</a>` : ""}
      </small>
    </div>
    <div>${breadcrumb(node, ctx)}</div>
    <table class="u2-table cmsBeTree">
      <thead><tr>
        <th style="width:1.25rem">${t`No.`}
        <th style="min-width:14rem">${t`Page`}
        <th class=-num>${t`Clicks`}
        <th class=-num>${t`Impressions`}
        <th class=-num>CTR
        <th class=-num>${t`Avg. pos.`}
        <th>${t`Top search queries`}
        <th class=-num>${t`Index`}
      <tbody cms-part=list>${listRows(node, { ctx, vars }, stats, activeSource)}
    </table>
  </div>
</div>`;
}

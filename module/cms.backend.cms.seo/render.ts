import { html } from "@qino/qino";
import {
  AI_CRAWLERS,
  BING_KEY_HOST,
  buildRobots,
  FILE_PRESETS,
  gscAccounts,
  gscConnectUrl,
  hasGoogleOAuth,
  hasOAuthGrant,
  META_PRESETS,
  pageStats,
  readSeoMap,
  services,
} from "@qino/qino/seo";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const NS = "cms.backend.cms.seo";
const PINNED_META = new Set(["google-site-verification", "msvalidate.01"]);
const PRESET_META_MAP = new Map<string, (typeof META_PRESETS)[number]>(META_PRESETS.map((p) => [p.key, p]));

const META_GROUPS = [
  { id: "search", label: "Search engines" },
  { id: "audit", label: "SEO audit tools" },
  { id: "social", label: "Social & brand" },
  { id: "monetization", label: "Ads & affiliate" },
  { id: "trust", label: "Security & trust" },
] as const;

const SERVICE_GROUPS = [
  { id: "analytics", label: "Analytics" },
  { id: "heatmaps", label: "Heatmaps & session replay" },
  { id: "marketing", label: "Marketing & conversion pixels" },
] as const;

function extLink(url?: string) {
  return url ? html` <a class=-ext href="${url}" target=_blank rel=noopener title="${url}">↗</a>` : "";
}

function blocksAllCrawlers(robotsText: string): boolean {
  return /User-agent:\s*\*\s*\n(?:[^\n]*\n)*?Disallow:\s*\/\s*(?:\n|$)/i.test(robotsText);
}

export function renderRobotsPreview(_node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  return buildRobots(ctx).then((body) => html`<pre class=-pre>${body}</pre>`);
}

/** Renders Google + Bing plus any other active meta verifications, keeping the table concise. */
export function renderMetaList(node: Node): Promise<HtmlString> {
  return node.app.t.with(NS, async () => {
    const meta = await readSeoMap(node.app, "meta");
    const keys = [...PINNED_META, ...Object.keys(meta).filter((k) => !PINNED_META.has(k))];
    return html`<table class=u2-table>
      <tbody>
        ${keys.map((key) => {
          const preset = PRESET_META_MAP.get(key);
          const val = meta[key] ?? "";
          const pinned = PINNED_META.has(key);
          return html`<tr ${val ? "data-active" : ""}>
            <th>
              <label for="seo-meta-${key}">${preset?.label ?? key}</label>${extLink(preset?.url)}
              <br><small><code>${key}</code></small>
            <td><input id="seo-meta-${key}" data-meta="${key}" value="${val}" placeholder="${preset?.placeholder ?? "Verification code"}">
            <td class=-btns>${!pinned ? html`<button type=button class=u2-unstyle data-delete-meta="${key}" title="Delete"><u2-ico icon=delete>✕</u2-ico></button>` : ""}`;
        })}
      </tbody>
    </table>`;
  });
}

/** Renders only active analytics/heatmap/marketing services so unused platforms don't clutter the UI. */
export function renderServiceList(node: Node): Promise<HtmlString> {
  return node.app.t.with(NS, async () => {
    const t = node.app.t;
    const all = services(node.app);
    const values = await readSeoMap(node.app, "services");
    const active = all.filter((s) => values[s.id]);
    if (!active.length) {
      return html.async`<div class=-body><small>${t`No analytics or marketing tags active yet. Choose a service below or paste a snippet above.`}</small></div>`;
    }
    return html`<table class=u2-table>
      <tbody>
        ${active.map((s) => html`<tr data-active>
          <th>
            <label for="seo-svc-${s.id}">${s.label}</label>${extLink(s.url)}
            ${s.hint ? html`<br><small>${s.hint}</small>` : ""}
          <td><input id="seo-svc-${s.id}" data-service="${s.id}" value="${values[s.id]}" placeholder="${s.placeholder}">
          <td class=-btns><button type=button class=u2-unstyle data-delete-service="${s.id}" title="Delete"><u2-ico icon=delete>✕</u2-ico></button>`)}
      </tbody>
    </table>`;
  });
}

export function renderFiles(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  return node.app.t.with(NS, async () => {
    const t = node.app.t;
    const appUrl = ctx.req.appUrl;
    const files = await readSeoMap(node.app, "files");
    const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length) return html``;
    return html.async`<table class=u2-table>
      <thead><tr>
        <th>${t`File`}
        <th>${t`Preview`}
        <th>
      <tbody>
        ${entries.map(([path, content]) => html`<tr>
          <td><a href="${appUrl}${path}" target=_blank><code>${path}</code></a>
          <td><small>${content.slice(0, 60)}${content.length > 60 ? "…" : ""}</small>
          <td class=-btns>
            <button type=button class=u2-unstyle data-edit-file="${path}" data-content="${content}" title="Edit"><u2-ico icon=edit>✎</u2-ico></button>
            <button type=button class=u2-unstyle data-delete-file="${path}" title="Delete"><u2-ico icon=delete>✕</u2-ico></button>`)}
      </tbody>
    </table>`;
  });
}

export function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  return node.app.t.with(NS, async () => {
    const app = node.app;
    const t = app.t;
    const set = app.settings.seo;
    const appUrl = ctx.req.appUrl;

    const [
      meta, files, svcValues, robots, llms, links, indexnow, titlePrefix, titleSuffix,
      excludeLoggedIn, blockIndexing, structuredData, coreUrl, treeSeo, robotsFull,
      gscAcc, gscProp, gscDays, gscLastSync, gscLastError, statsMap, oauthAccounts, googleOAuthReady, oauthAdminNode,
      bingKey, bingUrl, bingLastSync, bingLastError, bingStatsMap, auditNode, rankingNode, insightsNode,
    ] = await Promise.all([
      readSeoMap(app, "meta"),
      readSeoMap(app, "files"),
      readSeoMap(app, "services"),
      set.robots,
      set.llms,
      set.links,
      set.indexnow,
      set.titlePrefix,
      set.titleSuffix,
      set.excludeLoggedIn,
      set.blockIndexing,
      set.structuredData,
      app.settings.core.url,
      node.cms.nodeByModule("cms.backend.cms.tree.seo"),
      buildRobots(ctx),
      set.gsc?.account,
      set.gsc?.property,
      set.gsc?.days,
      set.gsc?.lastSync,
      set.gsc?.lastError,
      pageStats(app, "google").catch(() => new Map()),
      gscAccounts(app, ctx.userId),
      hasGoogleOAuth(app),
      node.cms.nodeByModule("cms.backend.superuser.security.auth.oauth"),
      app.settings.core.keys[BING_KEY_HOST],
      set.bing?.siteUrl,
      set.bing?.lastSync,
      set.bing?.lastError,
      pageStats(app, "bing").catch(() => new Map()),
      node.cms.nodeByModule("cms.backend.cms.seo.audit"),
      node.cms.nodeByModule("cms.backend.cms.seo.ranking"),
      node.cms.nodeByModule("cms.backend.cms.seo.insights"),
    ]);

    const auditUrl = auditNode ? await auditNode.url() : "";
    const rankingUrl = rankingNode ? await rankingNode.url() : "";
    const insightsUrl = insightsNode ? await insightsNode.url() : "";

    const bingKeySet = !!String(bingKey ?? "").trim();
    const bingUrlVal = String(bingUrl ?? "").trim();
    const bingSyncTs = Number(bingLastSync ?? 0);
    const bingErrVal = String(bingLastError ?? "").trim();

    const gscHost = ctx.req.url.hostname.replace(/^www\./, "");
    const gscSuggestions = [
      `sc-domain:${gscHost}`,
      `${ctx.req.url.origin}${appUrl}`,
    ];
    const oauthReady = hasOAuthGrant(app);
    const oauthAdminUrl = oauthAdminNode ? await oauthAdminNode.url() : "";
    const gscPropVal = String(gscProp ?? "").trim();
    const gscAccVal = String(gscAcc ?? "").trim();
    const gscDaysVal = Number(gscDays ?? 28) || 28;
    const gscSyncTs = Number(gscLastSync ?? 0);
    const gscErrVal = String(gscLastError ?? "").trim();

    const treeSeoUrl = treeSeo ? await treeSeo.url() : "";
    const siteUrl = String(coreUrl ?? "").trim() || (ctx.req.url.origin + appUrl);
    const encodedSiteUrl = encodeURIComponent(siteUrl);
    const allServices = services(app);
    const aiTrainingRules = AI_CRAWLERS.filter((c) => c.kind === "training").map((c) => `User-agent: ${c.agent}\nDisallow: /`);
    const aiSearchRules = AI_CRAWLERS.filter((c) => c.kind === "search").map((c) => `User-agent: ${c.agent}\nAllow: /`);

    const indexnowVal = String(indexnow ?? "").trim();
    const llmsVal = String(llms ?? "").trim();
    const prefixVal = String(titlePrefix ?? "");
    const suffixVal = String(titleSuffix ?? "");

    const badges: string[] = [];
    for (const k of Object.keys(meta)) badges.push(PRESET_META_MAP.get(k)?.label ?? k);
    for (const p of Object.keys(files)) badges.push(p);
    for (const id of Object.keys(svcValues)) badges.push(allServices.find((s) => s.id === id)?.label ?? id);
    if (indexnowVal) badges.push("IndexNow");
    if (llmsVal) badges.push("llms.txt");
    if (gscPropVal) badges.push("Search Console Sync");
    if (bingKeySet && bingUrlVal) badges.push("Bing Webmaster Sync");

    const robotsWarning = blocksAllCrawlers(robotsFull);
    const extraMetaPresets = META_PRESETS.filter((p) => !PINNED_META.has(p.key));

    return html.async`<div class=CmsSeo>

  <div class=u2-card>
    <div class=-head>${t`Quick setup & status`} <small data-status aria-live=polite></small></div>
    <div class=-body>
      ${blockIndexing ? html.async`<u2-alert open variant=warning>${t`Staging mode active: search engines are blocked via X-Robots-Tag and robots.txt.`}</u2-alert>` : ""}
      ${!blockIndexing && robotsWarning ? html.async`<u2-alert open variant=warning>${t`Warning: robots.txt currently blocks all crawlers (User-agent: * / Disallow: /).`}</u2-alert>` : ""}
      <form data-quick-paste class=-row>
        <input name=snippet aria-label="${t`Quick setup & status`}" placeholder="${t`Paste any snippet (<meta>, <script>, G-XXXX, google….html, did:plc:…) — auto-detected`}">
        <button>${t`Detect & activate`}</button>
        <button type=button data-verify-live>${t`Verify live`}</button>
      </form>
      <div class=-badges>
        ${badges.length
          ? badges.map((b) => html`<span class=-badge>✓ ${b}</span>`)
          : html.async`<small>${t`No external services configured yet.`}</small>`}
      </div>
    </div>
  </div>

  <div class=-cols>

    <div class=-col>

      <div class=u2-card>
        <div class=-head>${t`Verification & ownership`} <small data-status aria-live=polite></small></div>
        <div cms-part=metaList>${renderMetaList(node)}</div>
        <div class=-body>
          <form data-add-meta class=-stack>
            <div class=-row>
              <select name=preset data-meta-preset aria-label="${t`Add platform`}">
                <option value="">${t`Add another platform…`}
                ${META_GROUPS.map((g) => {
                  const items = extraMetaPresets.filter((p) => p.group === g.id);
                  return items.length ? html`<optgroup label="${g.label}">
                    ${items.map((p) => html`<option value="${p.key}" data-placeholder="${p.placeholder}">${p.label}`)}
                  </optgroup>` : "";
                })}
                <option value="__custom__">${t`Custom meta tag…`}
              </select>
              <input name=key hidden placeholder="${t`Custom meta name`}">
            </div>
            <div class=-row>
              <input name=value required placeholder="${t`Verification code or full <meta> tag`}">
              <button>${t`Add`}</button>
            </div>
          </form>
        </div>
      </div>

      <div class=u2-card>
        <div class=-head>${t`Analytics, heatmaps & tags`} <small data-status aria-live=polite></small></div>
        <div cms-part=serviceList>${renderServiceList(node)}</div>
        <div class=-body>
          <form data-add-service class=-stack>
            <div class=-row>
              <select name=id data-service-select required aria-label="${t`Add service`}">
                <option value="">${t`Add service…`}
                ${SERVICE_GROUPS.map((g) => html`<optgroup label="${g.label}">
                  ${allServices.filter((s) => s.group === g.id).map((s) => html`<option value="${s.id}" data-placeholder="${s.placeholder}">${s.label}`)}
                </optgroup>`)}
              </select>
            </div>
            <div class=-row>
              <input name=value required placeholder="${t`ID or full <script> snippet`}">
              <button>${t`Add`}</button>
            </div>
          </form>
          <label class=-check>
            <input type=checkbox data-scalar=excludeLoggedIn ${excludeLoggedIn !== false ? "checked" : ""}>
            <small>${t`Exclude signed-in users from tracking`}</small>
          </label>
        </div>
      </div>

      <div class=u2-card>
        <div class=-head>${t`Verification & standard files`} <small data-status aria-live=polite></small></div>
        <div cms-part=files>${renderFiles(node, { ctx })}</div>
        <div class=-body>
          <form data-add-file class=-stack>
            <div class=-row>
              <select data-file-preset aria-label="${t`Preset`}">
                <option value="">${t`Choose preset…`}
                ${FILE_PRESETS.map((p) => html`<option value="${p.path}" data-template="${p.template}">${p.label} (${p.path})`)}
              </select>
              <button type=button data-upload-trigger>${t`Upload file…`}</button>
              <input type=file data-file-upload hidden>
            </div>
            <input name=path required placeholder="${t`Path, e.g. googleXXXX.html or .well-known/security.txt`}">
            <textarea name=content required rows=3 placeholder="${t`File content`}"></textarea>
            <div><button>${t`Save file`}</button></div>
          </form>
        </div>
      </div>

    </div>

    <div class=-col>

      <div class=u2-card>
        <div class=-head>${t`Search engines & discovery`} <small data-status aria-live=polite></small></div>
        <div class=-body>
          <div class=-links>
            <a href="${appUrl}robots.txt" target=_blank>robots.txt</a>
            <a href="${appUrl}sitemap.xml" target=_blank>sitemap.xml</a>
            <button type=button class=u2-unstyle data-copy-url="${appUrl}sitemap.xml">${t`Copy sitemap URL`}</button>
            ${llmsVal ? html`<a href="${appUrl}llms.txt" target=_blank>llms.txt</a>` : ""}
            ${treeSeoUrl ? html.async`<a href="${treeSeoUrl}">${t`Page-by-page SEO`}</a>` : ""}
            ${rankingUrl ? html.async`<a href="${rankingUrl}">${t`SEO Ranking`}</a>` : ""}
            ${auditUrl ? html.async`<a href="${auditUrl}">${t`SEO Audit`}</a>` : ""}
            ${insightsUrl ? html.async`<a href="${insightsUrl}">${t`SEO Insights`}</a>` : ""}
            <a href="https://pagespeed.web.dev/analysis?url=${encodedSiteUrl}" target=_blank rel=noopener>PageSpeed ↗</a>
            <a href="https://search.google.com/test/rich-results?url=${encodedSiteUrl}" target=_blank rel=noopener>Rich Results ↗</a>
          </div>
          <label class=-check>
            <input type=checkbox data-scalar=blockIndexing ${blockIndexing ? "checked" : ""}>
            <small>${t`Block search engines (Staging / Development)`}</small>
          </label>
          <label class=-check>
            <input type=checkbox data-scalar=structuredData ${structuredData !== false ? "checked" : ""}>
            <small>${t`Emit WebSite & Organization JSON-LD from identity settings`}</small>
          </label>
        </div>
        <table class=u2-table>
          <tr>
            <th><label for=seo-title-prefix>${t`Title prefix`}</label>
            <td><input id=seo-title-prefix data-scalar=titlePrefix value="${prefixVal}" placeholder="${t`e.g. Brand | `}">
          <tr>
            <th><label for=seo-title-suffix>${t`Title suffix`}</label>
            <td>
              <input id=seo-title-suffix data-scalar=titleSuffix value="${suffixVal}" placeholder="${t`e.g. — Brand`}">
              <small class=-preview data-title-preview data-sample="${t`Example page`}">${t`Preview`}: ${prefixVal}${t`Example page`}${suffixVal}</small>
          <tr>
            <th>
              <label for=seo-robots>robots.txt</label><br>
              <small>${t`Extra rules appended to robots.txt`}</small>
            <td>
              <textarea id=seo-robots data-scalar=robots rows=4 placeholder="User-agent: GPTBot&#10;Disallow: /">${robots}</textarea>
              <div class=-actions>
                <button type=button data-append-robots="${aiTrainingRules.join("\n\n")}">${t`Block AI training`}</button>
                <button type=button data-append-robots="${aiSearchRules.join("\n\n")}">${t`Allow AI search`}</button>
              </div>
              <details class=-preview-box>
                <summary><small>${t`Preview generated robots.txt`}</small></summary>
                <div cms-part=robotsPreview><pre class=-pre>${robotsFull}</pre></div>
              </details>
          <tr>
            <th>
              <label for=seo-llms>llms.txt</label><br>
              <small>${t`Site summary for AI assistants`}</small>
            <td>
              <textarea id=seo-llms data-scalar=llms rows=3 placeholder="# Site Name&#10;> Short description">${llms}</textarea>
              <div class=-actions>
                <button type=button data-generate-llms>${t`Generate template from site`}</button>
              </div>
          <tr>
            <th>
              <label for=seo-indexnow>IndexNow</label><br>
              <small>${t`Instant indexing (Bing, Yandex, Seznam, Naver)`}</small>
            <td>
              <div class=-row>
                <input id=seo-indexnow data-scalar=indexnow value="${indexnowVal}" placeholder="${t`8–128 alphanumeric chars`}">
                <button type=button data-generate-indexnow>${t`Generate`}</button>
                <button type=button data-ping-indexnow ${indexnowVal ? "" : "disabled"}>${t`Ping sitemap`}</button>
              </div>
              ${indexnowVal ? html`<small><a href="${appUrl}${indexnowVal}.txt" target=_blank>${indexnowVal}.txt</a></small>` : ""}
        </table>
      </div>

      <div class=u2-card>
        <div class=-head>Google Search Console (OAuth) <small data-status aria-live=polite></small></div>
        ${!oauthReady
          ? html.async`<div class=-body><small>${t`Install auth.oauth.grant and configure a Google OAuth provider to sync clicks, impressions and positions into the SEO tree.`}</small></div>`
          : !googleOAuthReady
          ? html.async`<div class=-body><small>${t`Configure a Google OAuth provider ("google") first`} ${oauthAdminUrl ? html.async`(<a href="${oauthAdminUrl}">${t`OAuth settings`}</a>)` : ""}.</small></div>`
          : !oauthAccounts.length
          ? html.async`<div class=-body>
              ${gscErrVal ? html`<u2-alert open variant=warning>${gscErrVal}</u2-alert>` : ""}
              <div class=-stack>
                <small>${t`Connect your Google account once to pull clicks, impressions, CTR and average position daily into Page-by-page SEO.`}</small>
                <div><a class=u2-btn href="${gscConnectUrl(ctx)}">${t`Connect Google Search Console`}</a></div>
              </div>
            </div>`
          : html.async`<form data-gsc-form>
              ${gscErrVal ? html`<div class=-body><u2-alert open variant=warning>${gscErrVal}</u2-alert></div>` : ""}
              <table class=u2-table>
                <tr>
                  <th><label for=seo-gsc-account title="${t`Google account used to read Search Console data`}">${t`Google account`}</label>
                  <td>
                    <div class=-row>
                      <select id=seo-gsc-account name=account title="${t`Google account used to read Search Console data`}">
                        ${oauthAccounts.map((a) => html`<option value="${a.account}" ${a.account === gscAccVal ? "selected" : ""}>${a.label}`)}
                      </select>
                      <a href="${gscConnectUrl(ctx)}" title="${t`Sign in again or add another Google account`}"><small>${t`Reconnect`}</small></a>
                    </div>
                <tr>
                  <th><label for=seo-gsc-property title="${t`Website property in Google Search Console (e.g. sc-domain:example.com or https://example.com/)`}">${t`Search Console property`}</label>
                  <td>
                    <div class=-row>
                      <input id=seo-gsc-property name=property list=gsc-properties value="${gscPropVal}" placeholder="sc-domain:${gscHost}" title="${t`Website property in Google Search Console (e.g. sc-domain:example.com or https://example.com/)`}">
                      <datalist id=gsc-properties>
                        ${gscSuggestions.map((s) => html`<option value="${s}">`)}
                      </datalist>
                      <button type=button data-gsc-load title="${t`Fetch available websites from your Google Search Console account`}">${t`Load properties`}</button>
                    </div>
                    <div data-gsc-picker hidden></div>
                <tr>
                  <th><label for=seo-gsc-days title="${t`How many past days of clicks, impressions and positions to sync`}">${t`Period`}</label>
                  <td>
                    <select id=seo-gsc-days name=days title="${t`How many past days of clicks, impressions and positions to sync`}">
                      ${[7, 28, 90].map((d) => html.async`<option value="${d}" ${d === gscDaysVal ? "selected" : ""}>${t`Last ${d} days`}`)}
                    </select>
              </table>
              <div class=-body>
                <div class=-actions>
                  <button title="${t`Save selected account, property and period`}">${t`Save`}</button>
                  <button type=button data-gsc-sync ${gscPropVal ? "" : "disabled"} title="${t`Fetch clicks, impressions and average position now (also runs daily via cron)`}">${t`Sync now`}</button>
                </div>
                <small class=-preview>
                  ${gscSyncTs ? html.async`${t`Last sync`}: ${new Date(gscSyncTs * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC · ${statsMap.size} ${t`pages`}` : t`Not synced yet.`}
                </small>
              </div>
            </form>`}
      </div>

      <div class=u2-card>
        <div class=-head>Bing Webmaster Tools (API) <small data-status aria-live=polite></small></div>
        <form data-bing-form data-has-key="${bingKeySet ? "1" : ""}" autocomplete=off>
          ${bingErrVal ? html`<div class=-body><u2-alert open variant=warning>${bingErrVal}</u2-alert></div>` : ""}
          <table class=u2-table>
            <tr>
              <th>
                <label for=seo-bing-key title="${t`API key from Bing Webmaster Tools (Settings → API Access)`}">${t`API key`}</label>
                <a class=-ext href="https://www.bing.com/webmasters/home" target=_blank rel=noopener title="https://www.bing.com/webmasters/home">↗</a>
              <td>
                <input id=seo-bing-key name=apiKey type=password autocomplete=new-password spellcheck=false placeholder="${bingKeySet ? t`Saved (enter new key to replace)` : t`Paste Bing Webmaster API key`}" title="${t`API key from Bing Webmaster Tools (Settings → API Access)`}">
            <tr>
              <th><label for=seo-bing-url title="${t`Site URL as registered in Bing Webmaster Tools (e.g. https://example.com/)`}">${t`Site URL`}</label>
              <td>
                <input id=seo-bing-url name=siteUrl list=bing-sites value="${bingUrlVal}" placeholder="${ctx.req.url.origin}${appUrl}" title="${t`Site URL as registered in Bing Webmaster Tools (e.g. https://example.com/)`}">
                <datalist id=bing-sites><option value="${ctx.req.url.origin}${appUrl}"></datalist>
          </table>
          <div class=-body>
            <div class=-actions>
              <button title="${t`Save Bing API key and site URL`}">${t`Save`}</button>
              <button type=button data-bing-sync ${bingKeySet && bingUrlVal ? "" : "disabled"} title="${t`Fetch clicks, impressions, queries and backlinks from Bing now (also runs daily via cron)`}">${t`Sync now`}</button>
              <button type=button data-bing-sitemap ${bingKeySet && bingUrlVal ? "" : "disabled"} title="${t`Submit sitemap.xml to Bing Webmaster Tools`}">${t`Submit sitemap`}</button>
            </div>
            <small class=-preview>
              ${bingSyncTs ? html.async`${t`Last sync`}: ${new Date(bingSyncTs * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC · ${bingStatsMap.size} ${t`pages`}` : t`Not synced yet.`}
            </small>
          </div>
        </form>
      </div>

      <div class=u2-card>
        <div class=-head>${t`Site links`} <small data-status aria-live=polite></small></div>
        <div class=-body>
          <small>${t`One per line as \`rel href\` (e.g. Mastodon \`me https://mastodon.social/@you\`, WebSub \`hub https://…\`).`}</small>
          <textarea data-scalar=links rows=3 placeholder="me https://mastodon.social/@you&#10;hub https://pubsubhubbub.appspot.com/">${links}</textarea>
        </div>
      </div>

    </div>

  </div>

</div>`;
  });
}

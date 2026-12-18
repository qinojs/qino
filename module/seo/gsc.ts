import { unixTime } from "@qino/qino";

import type { App, Ctx } from "@qino/qino";

const oauthGrant = () => import("@qino/qino/auth.oauth.grant");

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const GSC_API = "https://www.googleapis.com/webmasters/v3";
const INSPECT_API = "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";

export type QueryStat = { q: string; clicks: number; impressions: number; ctr: number; position: number };

export type PageStat = {
  url: string;
  clicks: number;
  impressions: number;
  prevClicks: number;
  prevImpressions: number;
  ctr: number;
  position: number;
  queries: QueryStat[];
  updated: number;
};

export type GscSummary = {
  clicks: number;
  impressions: number;
  prevClicks: number;
  prevImpressions: number;
  ctr: number;
  position: number;
  days: number;
  updated: number;
  daily: { date: string; clicks: number; impressions: number }[];
  topQueries: QueryStat[];
  devices: { device: string; clicks: number; impressions: number }[];
  countries: { country: string; clicks: number; impressions: number }[];
  sitemaps: { path: string; lastDownloaded: string; warnings: number; errors: number; submitted: number }[];
  backlinks?: number;
};

export type UrlInspection = {
  url: string;
  verdict: string;
  coverageState: string;
  lastCrawlTime: string;
  googleCanonical: string;
  userCanonical: string;
  crawledAs: string;
  indexingState: string;
};

type GscRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number };

/** Normalizes a full URL or relative path to a comparable pathname (leading slash, no trailing slash except "/"). */
export function normalizeStatsPath(raw: string): string {
  try {
    const p = raw.startsWith("http://") || raw.startsWith("https://") ? new URL(raw).pathname : raw.split(/[?#]/)[0];
    const clean = ("/" + p).replace(/\/+/g, "/");
    return clean.length > 1 ? clean.replace(/\/+$/, "") : "/";
  } catch {
    return raw;
  }
}

/** Whether `auth.oauth.grant` is linked on this app. */
export function hasOAuthGrant(app: App): boolean {
  return !!app.modules.linked("auth.oauth.grant");
}

/** Whether a configured `google` OAuth provider exists in `oauth_provider`. */
export async function hasGoogleOAuth(app: App): Promise<boolean> {
  if (!hasOAuthGrant(app)) return false;
  const row = await app.db.row`SELECT id FROM oauth_provider WHERE name = 'google' AND client_id <> '' LIMIT 1`.catch(() => null);
  return !!row;
}

/** OAuth URL to connect a Google account with Search Console read scope. */
export async function gscConnectUrl(ctx: Ctx, returnTo?: string): Promise<string> {
  const { grantUrl } = await oauthGrant();
  return grantUrl(ctx, "google", [GSC_SCOPE], returnTo);
}

/** Lists Google accounts that the given user already granted Search Console access to. */
export async function gscAccounts(app: App, usrId: number) {
  if (!hasOAuthGrant(app) || !usrId) return [];
  const { grants } = await oauthGrant();
  const list = await grants(app, usrId);
  return list.filter((g) => g.provider === "google" && g.scopes.split(/[\s,]+/).includes(GSC_SCOPE));
}

async function gscBearer(app: App, usrId?: number, account?: string): Promise<string | undefined> {
  if (!hasOAuthGrant(app)) return undefined;
  const uid = usrId ?? Number(await app.settings.seo.gsc?.usrId ?? 0);
  if (!uid) return undefined;
  const acc = account ?? (String(await app.settings.seo.gsc?.account ?? "").trim() || undefined);
  const { token } = await oauthGrant();
  return token(app, uid, "google", [GSC_SCOPE], acc);
}

async function apiError(res: Response, fallback: string): Promise<Error> {
  const data = await res.json().catch(() => null) as { error?: { message?: string } } | null;
  const detail = data?.error?.message?.trim();
  return new Error(detail ? `${fallback} (HTTP ${res.status}): ${detail}` : `${fallback} (HTTP ${res.status}).`);
}

/** Lists Search Console properties accessible to the connected Google account. */
export async function gscProperties(
  app: App,
  options: { usrId?: number; account?: string; bearer?: string; fetcher?: typeof fetch } = {},
): Promise<{ siteUrl: string; permissionLevel: string }[]> {
  const bearer = options.bearer ?? await gscBearer(app, options.usrId, options.account);
  if (!bearer) throw new Error("Google Search Console is not connected.");
  const fetcher = options.fetcher ?? fetch;
  const res = await fetcher(`${GSC_API}/sites`, { headers: { authorization: `Bearer ${bearer}` } });
  if (!res.ok) throw await apiError(res, "Google Search Console API error");
  const data = await res.json() as { siteEntry?: { siteUrl: string; permissionLevel: string }[] };
  return (data.siteEntry ?? []).sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

function isoDateDaysAgo(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
}

async function queryGsc(
  fetcher: typeof fetch,
  bearer: string,
  property: string,
  body: Record<string, unknown>,
  required = false,
): Promise<GscRow[]> {
  const endpoint = `${GSC_API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
  const res = await fetcher(endpoint, {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (required) throw await apiError(res, "Google Search Console sync failed");
    return [];
  }
  const data = await res.json().catch(() => ({})) as { rows?: GscRow[] };
  return data.rows ?? [];
}

async function fetchSitemaps(fetcher: typeof fetch, bearer: string, property: string) {
  const res = await fetcher(`${GSC_API}/sites/${encodeURIComponent(property)}/sitemaps`, {
    headers: { authorization: `Bearer ${bearer}` },
  }).catch(() => null);
  if (!res?.ok) return [];
  const data = await res.json().catch(() => ({})) as {
    sitemap?: { path?: string; lastDownloaded?: string; warnings?: string; errors?: string; contents?: { submitted?: string }[] }[];
  };
  return (data.sitemap ?? []).map((s) => ({
    path: String(s.path ?? ""),
    lastDownloaded: String(s.lastDownloaded ?? ""),
    warnings: Number(s.warnings ?? 0),
    errors: Number(s.errors ?? 0),
    submitted: (s.contents ?? []).reduce((acc, c) => acc + Number(c.submitted ?? 0), 0),
  }));
}

/** Syncs page metrics, previous-period trends, top queries per page, daily series, devices, countries & sitemaps. */
export async function syncSearchConsole(
  app: App,
  options: { bearer?: string; property?: string; days?: number; fetcher?: typeof fetch } = {},
): Promise<{ synced: number; property: string; days: number }> {
  const gsc = app.settings.seo.gsc;
  const property = (options.property ?? String(await gsc?.property ?? "")).trim();
  if (!property) throw new Error("No Search Console property selected.");

  const bearer = options.bearer ?? await gscBearer(app);
  if (!bearer) {
    await gsc?.lastError("Google Search Console token missing or expired — please reconnect.");
    throw new Error("Google Search Console is not connected.");
  }

  const days = Math.max(1, Math.min(365, Number(options.days ?? await gsc?.days ?? 28) || 28));
  const fetcher = options.fetcher ?? fetch;
  // Search Console data lags ~2 days
  const curRange = { startDate: isoDateDaysAgo(days + 2), endDate: isoDateDaysAgo(2) };
  const prevRange = { startDate: isoDateDaysAgo(days * 2 + 2), endDate: isoDateDaysAgo(days + 3) };

  let curPages: GscRow[];
  let prevPages: GscRow[];
  let pageQueries: GscRow[];
  let dailyRows: GscRow[];
  let deviceRows: GscRow[];
  let countryRows: GscRow[];
  let sitemaps: GscSummary["sitemaps"];

  try {
    [curPages, prevPages, pageQueries, dailyRows, deviceRows, countryRows, sitemaps] = await Promise.all([
      queryGsc(fetcher, bearer, property, { ...curRange, dimensions: ["page"], rowLimit: 5000 }, true),
      queryGsc(fetcher, bearer, property, { ...prevRange, dimensions: ["page"], rowLimit: 5000 }),
      queryGsc(fetcher, bearer, property, { ...curRange, dimensions: ["page", "query"], rowLimit: 5000 }),
      queryGsc(fetcher, bearer, property, { ...curRange, dimensions: ["date"], rowLimit: 400 }),
      queryGsc(fetcher, bearer, property, { ...curRange, dimensions: ["device"], rowLimit: 10 }),
      queryGsc(fetcher, bearer, property, { ...curRange, dimensions: ["country"], rowLimit: 10 }),
      fetchSitemaps(fetcher, bearer, property),
    ]);
  } catch (e) {
    await gsc?.lastError((e as Error).message);
    throw e;
  }

  const now = unixTime();

  // Map previous period by truncated URL
  const prevMap = new Map<string, { clicks: number; impressions: number }>();
  let totalPrevClicks = 0, totalPrevImpressions = 0;
  for (const r of prevPages) {
    const url = r.keys?.[0]?.trim().slice(0, 512);
    if (!url) continue;
    const c = Math.round(Number(r.clicks ?? 0)), imp = Math.round(Number(r.impressions ?? 0));
    totalPrevClicks += c;
    totalPrevImpressions += imp;
    const prev = prevMap.get(url);
    if (prev) { prev.clicks += c; prev.impressions += imp; }
    else prevMap.set(url, { clicks: c, impressions: imp });
  }

  // Group top queries per page AND globally
  const queriesByPage = new Map<string, QueryStat[]>();
  const globalQueries = new Map<string, { clicks: number; impressions: number; posSum: number }>();
  for (const r of pageQueries) {
    const url = r.keys?.[0]?.trim().slice(0, 512);
    const q = r.keys?.[1]?.trim();
    if (!url || !q) continue;
    const clicks = Math.round(Number(r.clicks ?? 0));
    const impressions = Math.round(Number(r.impressions ?? 0));
    const position = Number(r.position ?? 0);
    const ctr = Number(r.ctr ?? 0);

    const list = queriesByPage.get(url) ?? [];
    if (list.length < 15) list.push({ q, clicks, impressions, ctr, position });
    queriesByPage.set(url, list);

    const g = globalQueries.get(q);
    if (g) { g.clicks += clicks; g.impressions += impressions; g.posSum += position * (impressions || 1); }
    else globalQueries.set(q, { clicks, impressions, posSum: position * (impressions || 1) });
  }

  // Deduplicate current page rows by truncated PK (512 chars)
  const dedup = new Map<string, { clicks: number; impressions: number; posSum: number }>();
  let totalClicks = 0, totalImpressions = 0, totalPosSum = 0;
  for (const r of curPages) {
    const url = r.keys?.[0]?.trim().slice(0, 512);
    if (!url) continue;
    const clicks = Math.round(Number(r.clicks ?? 0));
    const impressions = Math.round(Number(r.impressions ?? 0));
    const pos = Number(r.position ?? 0);
    totalClicks += clicks;
    totalImpressions += impressions;
    totalPosSum += pos * (impressions || 1);
    const prev = dedup.get(url);
    if (prev) { prev.clicks += clicks; prev.impressions += impressions; prev.posSum += pos * (impressions || 1); }
    else dedup.set(url, { clicks, impressions, posSum: pos * (impressions || 1) });
  }

  await app.db.transaction(async () => {
    await app.db.exec`DELETE FROM seo_page_stats WHERE source = 'google'`;
    for (const [url, v] of dedup) {
      const prev = prevMap.get(url);
      const topPageQueries = (queriesByPage.get(url) ?? [])
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, 5);
      await app.db.table("seo_page_stats").insert({
        source: "google",
        url,
        clicks: v.clicks,
        impressions: v.impressions,
        prev_clicks: prev?.clicks ?? 0,
        prev_impressions: prev?.impressions ?? 0,
        ctr: v.impressions ? v.clicks / v.impressions : 0,
        position: v.posSum / (v.impressions || 1),
        queries: topPageQueries.length ? JSON.stringify(topPageQueries) : "",
        updated: now,
      });
    }
  });

  const summary: GscSummary = {
    clicks: totalClicks,
    impressions: totalImpressions,
    prevClicks: totalPrevClicks,
    prevImpressions: totalPrevImpressions,
    ctr: totalImpressions ? totalClicks / totalImpressions : 0,
    position: totalImpressions ? totalPosSum / totalImpressions : 0,
    days,
    updated: now,
    daily: dailyRows
      .map((r) => ({ date: String(r.keys?.[0] ?? ""), clicks: Math.round(Number(r.clicks ?? 0)), impressions: Math.round(Number(r.impressions ?? 0)) }))
      .filter((d) => d.date)
      .sort((a, b) => a.date.localeCompare(b.date)),
    topQueries: [...globalQueries.entries()]
      .map(([q, v]) => ({ q, clicks: v.clicks, impressions: v.impressions, ctr: v.impressions ? v.clicks / v.impressions : 0, position: v.posSum / (v.impressions || 1) }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 20),
    devices: deviceRows.map((r) => ({
      device: String(r.keys?.[0] ?? ""),
      clicks: Math.round(Number(r.clicks ?? 0)),
      impressions: Math.round(Number(r.impressions ?? 0)),
    })),
    countries: countryRows.map((r) => ({
      country: String(r.keys?.[0] ?? "").toUpperCase(),
      clicks: Math.round(Number(r.clicks ?? 0)),
      impressions: Math.round(Number(r.impressions ?? 0)),
    })),
    sitemaps,
  };

  await Promise.all([
    gsc?.lastSync(now),
    gsc?.lastError(""),
    gsc?.summary(JSON.stringify(summary)),
  ]);
  return { synced: dedup.size, property, days };
}

/** Reads the cached site-wide Search Console summary (trends, top queries, devices, countries, sitemaps). */
export async function gscSummary(app: App): Promise<GscSummary | undefined> {
  const raw = String(await app.settings.seo.gsc?.summary ?? "").trim();
  if (!raw) return undefined;
  try { return JSON.parse(raw) as GscSummary; } catch { return undefined; }
}

/** Live-inspects a single URL's Google indexing status via the URL Inspection API. */
export async function gscInspectUrl(
  app: App,
  inspectionUrl: string,
  options: { bearer?: string; property?: string; fetcher?: typeof fetch } = {},
): Promise<UrlInspection> {
  const property = (options.property ?? String(await app.settings.seo.gsc?.property ?? "")).trim();
  if (!property) throw new Error("No Search Console property selected.");
  const bearer = options.bearer ?? await gscBearer(app);
  if (!bearer) throw new Error("Google Search Console is not connected.");
  const fetcher = options.fetcher ?? fetch;

  const res = await fetcher(INSPECT_API, {
    method: "POST",
    headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
    body: JSON.stringify({ inspectionUrl, siteUrl: property }),
  });
  if (!res.ok) throw await apiError(res, "Google URL Inspection failed");

  const data = await res.json() as {
    inspectionResult?: {
      indexStatusResult?: {
        verdict?: string;
        coverageState?: string;
        lastCrawlTime?: string;
        googleCanonical?: string;
        userCanonical?: string;
        crawledAs?: string;
        indexingState?: string;
      };
    };
  };
  const r = data.inspectionResult?.indexStatusResult ?? {};
  return {
    url: inspectionUrl,
    verdict: String(r.verdict ?? "UNKNOWN"),
    coverageState: String(r.coverageState ?? ""),
    lastCrawlTime: String(r.lastCrawlTime ?? ""),
    googleCanonical: String(r.googleCanonical ?? ""),
    userCanonical: String(r.userCanonical ?? ""),
    crawledAs: String(r.crawledAs ?? ""),
    indexingState: String(r.indexingState ?? ""),
  };
}

function parseQueries(raw: unknown): QueryStat[] {
  const str = String(raw ?? "").trim();
  if (!str) return [];
  try { return JSON.parse(str) as QueryStat[]; } catch { return []; }
}

function mergeQueries(a: QueryStat[], b: QueryStat[], limit = 5): QueryStat[] {
  const map = new Map<string, { clicks: number; impressions: number; posSum: number }>();
  for (const item of [...a, ...b]) {
    const prev = map.get(item.q);
    if (prev) {
      prev.clicks += item.clicks;
      prev.impressions += item.impressions;
      prev.posSum += item.position * (item.impressions || 1);
    } else {
      map.set(item.q, { clicks: item.clicks, impressions: item.impressions, posSum: item.position * (item.impressions || 1) });
    }
  }
  return [...map.entries()]
    .map(([q, v]) => ({ q, clicks: v.clicks, impressions: v.impressions, ctr: v.impressions ? v.clicks / v.impressions : 0, position: v.posSum / (v.impressions || 1) }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, limit);
}

/** Reads synced page stats keyed by normalized pathname. Pass `source` (`"google"`, `"bing"`, …) or omit for all combined. */
export async function pageStats(app: App, source?: string): Promise<Map<string, PageStat>> {
  const rows = source && source !== "all"
    ? await app.db.query`SELECT url, clicks, impressions, prev_clicks, prev_impressions, ctr, position, queries, updated FROM seo_page_stats WHERE source = ${source}`
    : await app.db.query`SELECT url, clicks, impressions, prev_clicks, prev_impressions, ctr, position, queries, updated FROM seo_page_stats`;
  const map = new Map<string, PageStat>();
  for (const r of rows) {
    const path = normalizeStatsPath(String(r.url ?? ""));
    const clicks = Number(r.clicks ?? 0);
    const impressions = Number(r.impressions ?? 0);
    const prevClicks = Number(r.prev_clicks ?? 0);
    const prevImpressions = Number(r.prev_impressions ?? 0);
    const position = Number(r.position ?? 0);
    const updated = Number(r.updated ?? 0);
    const queries = parseQueries(r.queries);
    const prev = map.get(path);
    if (!prev) {
      map.set(path, { url: String(r.url), clicks, impressions, prevClicks, prevImpressions, ctr: Number(r.ctr ?? 0), position, queries, updated });
    } else {
      const totalImp = prev.impressions + impressions;
      const totalClicks = prev.clicks + clicks;
      map.set(path, {
        url: prev.url,
        clicks: totalClicks,
        impressions: totalImp,
        prevClicks: prev.prevClicks + prevClicks,
        prevImpressions: prev.prevImpressions + prevImpressions,
        ctr: totalImp ? totalClicks / totalImp : 0,
        position: totalImp ? (prev.position * prev.impressions + position * impressions) / totalImp : prev.position,
        queries: mergeQueries(prev.queries, queries, 5),
        updated: Math.max(prev.updated, updated),
      });
    }
  }
  return map;
}

/** Lists configured/synced ranking sources (e.g. `["google", "bing"]`). */
export async function rankingSources(app: App): Promise<{ id: string; label: string; property: string; synced: boolean }[]> {
  const [gProp, gSum, bUrl, bSum] = await Promise.all([
    app.settings.seo.gsc?.property,
    app.settings.seo.gsc?.summary,
    app.settings.seo.bing?.siteUrl,
    app.settings.seo.bing?.summary,
  ]);
  const out: { id: string; label: string; property: string; synced: boolean }[] = [];
  if (String(gProp ?? "").trim()) out.push({ id: "google", label: "Google", property: String(gProp).trim(), synced: !!String(gSum ?? "").trim() });
  if (String(bUrl ?? "").trim()) out.push({ id: "bing", label: "Bing", property: String(bUrl).trim(), synced: !!String(bSum ?? "").trim() });
  return out;
}

function parseSummary(raw: unknown): GscSummary | undefined {
  const str = String(raw ?? "").trim();
  if (!str) return undefined;
  try { return JSON.parse(str) as GscSummary; } catch { return undefined; }
}

/** Reads a single source's summary (`"google"` or `"bing"`) or aggregates all available sources (`"all"` / omitted). */
export async function rankingSummary(app: App, source?: string): Promise<GscSummary | undefined> {
  if (source === "google") return parseSummary(await app.settings.seo.gsc?.summary);
  if (source === "bing") return parseSummary(await app.settings.seo.bing?.summary);

  const [gRaw, bRaw] = await Promise.all([
    app.settings.seo.gsc?.summary,
    app.settings.seo.bing?.summary,
  ]);
  const list = [parseSummary(gRaw), parseSummary(bRaw)].filter((x): x is GscSummary => !!x);
  if (!list.length) return undefined;
  if (list.length === 1) return list[0];

  let clicks = 0, impressions = 0, prevClicks = 0, prevImpressions = 0, posSum = 0, updated = 0, backlinks = 0;
  let topQueries: QueryStat[] = [];
  const dailyMap = new Map<string, { clicks: number; impressions: number }>();
  const devMap = new Map<string, { clicks: number; impressions: number }>();
  const ctryMap = new Map<string, { clicks: number; impressions: number }>();
  const sitemaps: GscSummary["sitemaps"] = [];

  for (const s of list) {
    clicks += s.clicks;
    impressions += s.impressions;
    prevClicks += s.prevClicks;
    prevImpressions += s.prevImpressions;
    posSum += s.position * (s.impressions || 1);
    updated = Math.max(updated, s.updated);
    backlinks += s.backlinks ?? 0;
    topQueries = mergeQueries(topQueries, s.topQueries, 20);
    for (const d of s.daily) {
      const p = dailyMap.get(d.date);
      if (p) { p.clicks += d.clicks; p.impressions += d.impressions; }
      else dailyMap.set(d.date, { clicks: d.clicks, impressions: d.impressions });
    }
    for (const d of s.devices) {
      const p = devMap.get(d.device);
      if (p) { p.clicks += d.clicks; p.impressions += d.impressions; }
      else devMap.set(d.device, { clicks: d.clicks, impressions: d.impressions });
    }
    for (const c of s.countries) {
      const p = ctryMap.get(c.country);
      if (p) { p.clicks += c.clicks; p.impressions += c.impressions; }
      else ctryMap.set(c.country, { clicks: c.clicks, impressions: c.impressions });
    }
    sitemaps.push(...s.sitemaps);
  }

  return {
    clicks,
    impressions,
    prevClicks,
    prevImpressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions ? posSum / impressions : 0,
    days: list[0].days,
    updated,
    daily: [...dailyMap.entries()].map(([date, v]) => ({ date, ...v })).sort((a, b) => a.date.localeCompare(b.date)),
    topQueries,
    devices: [...devMap.entries()].map(([device, v]) => ({ device, ...v })),
    countries: [...ctryMap.entries()].map(([country, v]) => ({ country, ...v })).sort((a, b) => b.clicks - a.clicks).slice(0, 10),
    sitemaps,
    ...(backlinks ? { backlinks } : {}),
  };
}

export type RankingOpportunity = {
  kind: "almost_page_1" | "low_ctr" | "traffic_drop";
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  prevClicks: number;
  topQuery?: string;
};

/** Derives actionable SEO quick wins from synced ranking stats without external API calls. */
export async function rankingOpportunities(app: App, source?: string): Promise<RankingOpportunity[]> {
  const stats = await pageStats(app, source);
  const out: RankingOpportunity[] = [];
  for (const stat of stats.values()) {
    const topQuery = stat.queries[0]?.q;
    if (stat.prevClicks >= 10 && stat.clicks < stat.prevClicks * 0.7) {
      out.push({ kind: "traffic_drop", url: stat.url, clicks: stat.clicks, impressions: stat.impressions, ctr: stat.ctr, position: stat.position, prevClicks: stat.prevClicks, topQuery });
    }
    if (stat.impressions >= 50 && stat.ctr < 0.02) {
      out.push({ kind: "low_ctr", url: stat.url, clicks: stat.clicks, impressions: stat.impressions, ctr: stat.ctr, position: stat.position, prevClicks: stat.prevClicks, topQuery });
    }
    if (stat.impressions >= 20 && stat.position >= 4 && stat.position <= 15) {
      out.push({ kind: "almost_page_1", url: stat.url, clicks: stat.clicks, impressions: stat.impressions, ctr: stat.ctr, position: stat.position, prevClicks: stat.prevClicks, topQuery });
    }
  }
  const rank = { traffic_drop: 0, low_ctr: 1, almost_page_1: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || b.impressions - a.impressions).slice(0, 30);
}

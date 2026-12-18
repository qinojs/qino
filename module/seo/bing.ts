import { unixTime } from "@qino/qino";

import type { App } from "@qino/qino";
import type { GscSummary, QueryStat, UrlInspection } from "./gsc.ts";

export const BING_KEY_HOST = "ssl.bing.com";
const BING_API = "https://ssl.bing.com/webmaster/api.svc/json";

type BingPageRow = {
  Query?: string;
  Url?: string;
  Date?: string;
  Clicks?: number;
  Impressions?: number;
  AvgClickPosition?: number;
  AvgImpressionPosition?: number;
};

/** Parses Bing's WCF date format `/Date(1700000000000-0800)/` into `YYYY-MM-DD`. */
export function parseBingDate(raw: string): string {
  const ms = raw.match(/\/Date\((-?\d+)/)?.[1];
  if (!ms) return raw.slice(0, 10);
  return new Date(Number(ms)).toISOString().slice(0, 10);
}

async function bingGet<T>(
  fetcher: typeof fetch,
  method: string,
  apiKey: string,
  params: Record<string, string>,
  required = false,
): Promise<T | undefined> {
  const q = new URLSearchParams({ apikey: apiKey, ...params });
  const res = await fetcher(`${BING_API}/${method}?${q}`);
  if (!res.ok) {
    if (!required) return undefined;
    const data = await res.json().catch(() => null) as { Message?: string } | null;
    const detail = data?.Message?.trim();
    throw new Error(detail ? `Bing Webmaster API error (HTTP ${res.status}): ${detail}` : `Bing Webmaster API error (HTTP ${res.status}).`);
  }
  const data = await res.json().catch(() => ({})) as { d?: T };
  return data.d;
}

/** Syncs Bing Webmaster page stats, queries, daily traffic, feeds (sitemaps) & backlinks into `seo_page_stats` (source = "bing"). */
export async function syncBingWebmaster(
  app: App,
  options: { apiKey?: string; siteUrl?: string; fetcher?: typeof fetch } = {},
): Promise<{ synced: number; siteUrl: string }> {
  const bing = app.settings.seo.bing;
  const apiKey = (options.apiKey ?? String(await app.settings.core.keys[BING_KEY_HOST] ?? "")).trim();
  if (!apiKey) throw new Error("Bing Webmaster API key is not configured.");
  const siteUrl = (options.siteUrl ?? String(await bing?.siteUrl ?? "")).trim();
  if (!siteUrl) throw new Error("Bing Webmaster site URL is not configured.");

  const fetcher = options.fetcher ?? fetch;
  type BingLinkCounts = { Count?: number }[] | { Links?: { Count?: number }[]; TotalPages?: number };
  let pageRows: BingPageRow[];
  let queryRows: BingPageRow[];
  let trafficRows: BingPageRow[];
  let feedRows: { Url?: string; LastCrawled?: string; UrlCount?: number; Status?: string }[];
  let linkCounts: BingLinkCounts | undefined;

  try {
    const [p, q, t, f, l] = await Promise.all([
      bingGet<BingPageRow[]>(fetcher, "GetPageStats", apiKey, { siteUrl }, true),
      bingGet<BingPageRow[]>(fetcher, "GetQueryStats", apiKey, { siteUrl }),
      bingGet<BingPageRow[]>(fetcher, "GetRankAndTrafficStats", apiKey, { siteUrl }),
      bingGet<{ Url?: string; LastCrawled?: string; UrlCount?: number; Status?: string }[]>(fetcher, "GetFeeds", apiKey, { siteUrl }),
      bingGet<BingLinkCounts>(fetcher, "GetLinkCounts", apiKey, { siteUrl }),
    ]);
    pageRows = Array.isArray(p) ? p : [];
    queryRows = Array.isArray(q) ? q : [];
    trafficRows = Array.isArray(t) ? t : [];
    feedRows = Array.isArray(f) ? f : [];
    linkCounts = l;
  } catch (e) {
    await bing?.lastError((e as Error).message);
    throw e;
  }

  const now = unixTime();

  // Aggregate page rows by URL (Bing returns daily entries per URL)
  const pages = new Map<string, { clicks: number; impressions: number; posSum: number }>();
  let totalClicks = 0, totalImpressions = 0, totalPosSum = 0;
  for (const r of pageRows) {
    const url = r.Url?.trim().slice(0, 512);
    if (!url) continue;
    const clicks = Math.round(Number(r.Clicks ?? 0));
    const impressions = Math.round(Number(r.Impressions ?? 0));
    const pos = Number(r.AvgImpressionPosition || r.AvgClickPosition || 0);
    totalClicks += clicks;
    totalImpressions += impressions;
    totalPosSum += pos * (impressions || 1);
    const prev = pages.get(url);
    if (prev) { prev.clicks += clicks; prev.impressions += impressions; prev.posSum += pos * (impressions || 1); }
    else pages.set(url, { clicks, impressions, posSum: pos * (impressions || 1) });
  }

  // Optional per-page top queries for top 15 pages (keeps API calls fast & bounded)
  const topUrls = [...pages.entries()]
    .sort(([, a], [, b]) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 15)
    .map(([u]) => u);
  const queriesByPage = new Map<string, QueryStat[]>();
  await Promise.all(topUrls.map(async (pageUrl) => {
    const raw = await bingGet<BingPageRow[]>(fetcher, "GetPageQueryStats", apiKey, { siteUrl, page: pageUrl });
    const rows = Array.isArray(raw) ? raw : [];
    const agg = new Map<string, { clicks: number; impressions: number; posSum: number }>();
    for (const r of rows) {
      const q = r.Query?.trim();
      if (!q) continue;
      const c = Math.round(Number(r.Clicks ?? 0)), imp = Math.round(Number(r.Impressions ?? 0));
      const pos = Number(r.AvgImpressionPosition || r.AvgClickPosition || 0);
      const prev = agg.get(q);
      if (prev) { prev.clicks += c; prev.impressions += imp; prev.posSum += pos * (imp || 1); }
      else agg.set(q, { clicks: c, impressions: imp, posSum: pos * (imp || 1) });
    }
    const top = [...agg.entries()]
      .map(([q, v]) => ({ q, clicks: v.clicks, impressions: v.impressions, ctr: v.impressions ? v.clicks / v.impressions : 0, position: v.posSum / (v.impressions || 1) }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 5);
    if (top.length) queriesByPage.set(pageUrl, top);
  }));

  await app.db.transaction(async () => {
    await app.db.exec`DELETE FROM seo_page_stats WHERE source = 'bing'`;
    for (const [url, v] of pages) {
      const qList = queriesByPage.get(url);
      await app.db.table("seo_page_stats").insert({
        source: "bing",
        url,
        clicks: v.clicks,
        impressions: v.impressions,
        prev_clicks: 0,
        prev_impressions: 0,
        ctr: v.impressions ? v.clicks / v.impressions : 0,
        position: v.posSum / (v.impressions || 1),
        queries: qList ? JSON.stringify(qList) : "",
        updated: now,
      });
    }
  });

  // Aggregate global queries
  const qMap = new Map<string, { clicks: number; impressions: number; posSum: number }>();
  for (const r of queryRows) {
    const q = r.Query?.trim();
    if (!q) continue;
    const c = Math.round(Number(r.Clicks ?? 0)), imp = Math.round(Number(r.Impressions ?? 0));
    const pos = Number(r.AvgImpressionPosition || r.AvgClickPosition || 0);
    const prev = qMap.get(q);
    if (prev) { prev.clicks += c; prev.impressions += imp; prev.posSum += pos * (imp || 1); }
    else qMap.set(q, { clicks: c, impressions: imp, posSum: pos * (imp || 1) });
  }

  // Daily series (last 28 points)
  const daily = trafficRows
    .map((r) => ({ date: parseBingDate(String(r.Date ?? "")), clicks: Math.round(Number(r.Clicks ?? 0)), impressions: Math.round(Number(r.Impressions ?? 0)) }))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-28);

  const linkList = Array.isArray(linkCounts) ? linkCounts : Array.isArray(linkCounts?.Links) ? linkCounts.Links : [];
  const backlinks = linkList.reduce((sum, r) => sum + Number(r.Count ?? 0), 0);

  const summary: GscSummary = {
    clicks: totalClicks,
    impressions: totalImpressions,
    prevClicks: 0,
    prevImpressions: 0,
    ctr: totalImpressions ? totalClicks / totalImpressions : 0,
    position: totalImpressions ? totalPosSum / totalImpressions : 0,
    days: daily.length || 28,
    updated: now,
    daily,
    topQueries: [...qMap.entries()]
      .map(([q, v]) => ({ q, clicks: v.clicks, impressions: v.impressions, ctr: v.impressions ? v.clicks / v.impressions : 0, position: v.posSum / (v.impressions || 1) }))
      .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
      .slice(0, 20),
    devices: [],
    countries: [],
    sitemaps: feedRows.map((f) => ({
      path: String(f.Url ?? ""),
      lastDownloaded: f.LastCrawled ? parseBingDate(f.LastCrawled) : "",
      warnings: 0,
      errors: f.Status && f.Status !== "Success" ? 1 : 0,
      submitted: Number(f.UrlCount ?? 0),
    })),
    ...(backlinks ? { backlinks } : {}),
  };

  await Promise.all([bing?.lastSync(now), bing?.lastError(""), bing?.summary(JSON.stringify(summary))]);
  return { synced: pages.size, siteUrl };
}

/** Live-checks a URL's indexing info in Bing Webmaster Tools. */
export async function bingInspectUrl(
  app: App,
  url: string,
  options: { apiKey?: string; siteUrl?: string; fetcher?: typeof fetch } = {},
): Promise<UrlInspection> {
  const apiKey = (options.apiKey ?? String(await app.settings.core.keys[BING_KEY_HOST] ?? "")).trim();
  const siteUrl = (options.siteUrl ?? String(await app.settings.seo.bing?.siteUrl ?? "")).trim();
  if (!apiKey || !siteUrl) throw new Error("Bing Webmaster Tools is not configured.");
  const info = await bingGet<{
    HttpStatus?: number;
    LastCrawledDate?: string;
    DiscoveryDate?: string;
    IsPage?: boolean;
  }>(options.fetcher ?? fetch, "GetUrlInfo", apiKey, { siteUrl, url }, true);
  const status = Number(info?.HttpStatus ?? 0);
  return {
    url,
    verdict: status === 200 ? "PASS" : status ? `HTTP ${status}` : "UNKNOWN",
    coverageState: info?.IsPage ? "Indexed by Bing" : "Not indexed",
    lastCrawlTime: info?.LastCrawledDate ? parseBingDate(info.LastCrawledDate) : "",
    googleCanonical: "",
    userCanonical: "",
    crawledAs: "Bingbot",
    indexingState: status ? `HTTP ${status}` : "",
  };
}

/** Submits a sitemap URL to Bing Webmaster Tools (`SubmitFeed`). */
export async function bingSubmitSitemap(
  app: App,
  feedUrl: string,
  options: { apiKey?: string; siteUrl?: string; fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; feedUrl: string }> {
  const apiKey = (options.apiKey ?? String(await app.settings.core.keys[BING_KEY_HOST] ?? "")).trim();
  const siteUrl = (options.siteUrl ?? String(await app.settings.seo.bing?.siteUrl ?? "")).trim();
  if (!apiKey || !siteUrl) throw new Error("Bing Webmaster Tools is not configured.");
  const fetcher = options.fetcher ?? fetch;
  const q = new URLSearchParams({ apikey: apiKey });
  const res = await fetcher(`${BING_API}/SubmitFeed?${q}`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ siteUrl, feedUrl }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null) as { Message?: string } | null;
    throw new Error(data?.Message?.trim() || `Bing SubmitFeed failed (HTTP ${res.status}).`);
  }
  return { ok: true, feedUrl };
}

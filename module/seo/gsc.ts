import { unixTime } from "@qino/qino";
import { grants, grantUrl, token } from "@qino/qino/auth.oauth.grant";

import type { App, Ctx } from "@qino/qino";

export const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const GSC_API = "https://www.googleapis.com/webmasters/v3";

export type PageStat = {
  url: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  updated: number;
};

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
export function gscConnectUrl(ctx: Ctx, returnTo?: string): string {
  return grantUrl(ctx, "google", [GSC_SCOPE], returnTo);
}

/** Lists Google accounts that the given user already granted Search Console access to. */
export async function gscAccounts(app: App, usrId: number) {
  if (!hasOAuthGrant(app) || !usrId) return [];
  const list = await grants(app, usrId);
  return list.filter((g) => g.provider === "google" && g.scopes.split(/[\s,]+/).includes(GSC_SCOPE));
}

async function gscBearer(app: App, usrId?: number, account?: string): Promise<string | undefined> {
  if (!hasOAuthGrant(app)) return undefined;
  const uid = usrId ?? Number(await app.settings.seo.gsc?.usrId ?? 0);
  if (!uid) return undefined;
  const acc = account ?? (String(await app.settings.seo.gsc?.account ?? "").trim() || undefined);
  return token(app, uid, "google", [GSC_SCOPE], acc);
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
  if (!res.ok) throw new Error(`Google Search Console API error (HTTP ${res.status}).`);
  const data = await res.json() as { siteEntry?: { siteUrl: string; permissionLevel: string }[] };
  return (data.siteEntry ?? []).sort((a, b) => a.siteUrl.localeCompare(b.siteUrl));
}

function isoDateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Syncs page-level Search Console metrics (clicks, impressions, CTR, position) into `seo_page_stats`. */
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
  const endpoint = `${GSC_API}/sites/${encodeURIComponent(property)}/searchAnalytics/query`;
  const res = await fetcher(endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${bearer}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      startDate: isoDateDaysAgo(days + 2), // Search Console data lags ~2 days
      endDate: isoDateDaysAgo(2),
      dimensions: ["page"],
      rowLimit: 5000,
    }),
  });

  if (!res.ok) {
    const msg = `Google Search Console sync failed (HTTP ${res.status}).`;
    await gsc?.lastError(msg);
    throw new Error(msg);
  }

  const data = await res.json() as {
    rows?: { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }[];
  };
  const rows = data.rows ?? [];
  const now = unixTime();
  // Deduplicate by truncated PK (512 chars) so duplicate or long URLs cannot abort the sync.
  const dedup = new Map<string, { clicks: number; impressions: number; positionSum: number }>();
  for (const r of rows) {
    const url = r.keys?.[0]?.trim().slice(0, 512);
    if (!url) continue;
    const clicks = Math.round(Number(r.clicks ?? 0));
    const impressions = Math.round(Number(r.impressions ?? 0));
    const pos = Number(r.position ?? 0);
    const prev = dedup.get(url);
    if (prev) {
      prev.clicks += clicks;
      prev.impressions += impressions;
      prev.positionSum += pos * (impressions || 1);
    } else {
      dedup.set(url, { clicks, impressions, positionSum: pos * (impressions || 1) });
    }
  }

  await app.db.exec`DELETE FROM seo_page_stats`;
  for (const [url, v] of dedup) {
    await app.db.table("seo_page_stats").insert({
      url,
      clicks: v.clicks,
      impressions: v.impressions,
      ctr: v.impressions ? v.clicks / v.impressions : 0,
      position: v.positionSum / (v.impressions || 1),
      updated: now,
    });
  }

  await Promise.all([gsc?.lastSync(now), gsc?.lastError("")]);
  return { synced: dedup.size, property, days };
}

/** Reads all synced Search Console page stats keyed by normalized pathname (aggregates duplicates like http/https). */
export async function pageStats(app: App): Promise<Map<string, PageStat>> {
  const rows = await app.db.query`SELECT url, clicks, impressions, ctr, position, updated FROM seo_page_stats`;
  const map = new Map<string, PageStat>();
  for (const r of rows) {
    const path = normalizeStatsPath(String(r.url ?? ""));
    const clicks = Number(r.clicks ?? 0);
    const impressions = Number(r.impressions ?? 0);
    const position = Number(r.position ?? 0);
    const updated = Number(r.updated ?? 0);
    const prev = map.get(path);
    if (!prev) {
      map.set(path, { url: String(r.url), clicks, impressions, ctr: Number(r.ctr ?? 0), position, updated });
    } else {
      const totalImp = prev.impressions + impressions;
      const totalClicks = prev.clicks + clicks;
      map.set(path, {
        url: prev.url,
        clicks: totalClicks,
        impressions: totalImp,
        ctr: totalImp ? totalClicks / totalImp : 0,
        position: totalImp ? (prev.position * prev.impressions + position * impressions) / totalImp : prev.position,
        updated: Math.max(prev.updated, updated),
      });
    }
  }
  return map;
}

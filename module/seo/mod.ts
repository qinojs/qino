import { detectServiceSnippet } from "./services.ts";
import { detectVerificationSnippet, isValidIndexNowKey } from "./verify.ts";

import type { App, Ctx } from "@qino/qino";
import type { DetectedSnippet } from "./verify.ts";

export {
  applyQuickPaste,
  buildRobots,
  invalidateCache,
  readSeoMap,
  saveFile,
  saveMeta,
  saveService,
  verifyLive,
} from "./plugin.ts";
export {
  BING_KEY_HOST,
  bingInspectUrl,
  bingSubmitSitemap,
  parseBingDate,
  syncBingWebmaster,
} from "./bing.ts";
export {
  GSC_SCOPE,
  gscAccounts,
  gscConnectUrl,
  gscInspectUrl,
  gscProperties,
  gscSummary,
  hasGoogleOAuth,
  hasOAuthGrant,
  normalizeStatsPath,
  pageStats,
  rankingOpportunities,
  rankingSources,
  rankingSummary,
  syncSearchConsole,
} from "./gsc.ts";
export type { GscSummary, PageStat, QueryStat, RankingOpportunity, UrlInspection } from "./gsc.ts";
export { detectServiceSnippet, extractServiceValue, registerService, serviceById, services } from "./services.ts";
export type { ServiceDef } from "./services.ts";
export {
  AI_CRAWLERS,
  detectVerificationSnippet,
  extractMetaContent,
  FILE_PRESETS,
  fileContentType,
  isValidIndexNowKey,
  isValidMetaName,
  META_PRESETS,
  normalizeFilePath,
  parseLinks,
} from "./verify.ts";
export type { DetectedSnippet } from "./verify.ts";

/** Detects any supported verification tag, file, link or analytics/pixel service from a pasted snippet. */
export function detectSnippet(app: App, raw: string): DetectedSnippet | undefined {
  return detectVerificationSnippet(raw) ?? detectServiceSnippet(app, raw);
}

/** Adds structured data (schema.org JSON-LD) to the document, indented in dev mode; `<` is escaped,
 *  so it can't end the element. */
export function jsonLd(ctx: Ctx, data: Record<string, unknown>): void {
  const json = JSON.stringify({ "@context": "https://schema.org", ...data }, null, ctx.dev ? 2 : 0).replace(/</g, "\\u003c");
  ctx.res.html.head += `<script type=application/ld+json>${json}</script>\n`;
}

/** Submits changed URLs to IndexNow (Bing, Yandex, Seznam, Naver, Yep). */
export async function notifyIndexNow(
  app: App,
  urls: string[],
  options: { endpoint?: string; fetcher?: typeof fetch } = {},
): Promise<{ ok: boolean; status: number; count: number }> {
  const key = String(await app.settings.seo.indexnow ?? "").trim();
  if (!isValidIndexNowKey(key)) throw new Error("IndexNow key is not configured");
  const clean = [...new Set(urls.map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u)))].slice(0, 10_000);
  if (!clean.length) return { ok: true, status: 204, count: 0 };

  const first = new URL(clean[0]);
  const keyLocation = `${first.origin}${app.appUrl}${key}.txt`;
  const endpoint = options.endpoint ?? "https://api.indexnow.org/indexnow";
  const fetcher = options.fetcher ?? fetch;
  const res = await fetcher(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: first.host, key, keyLocation, urlList: clean }),
  });
  return { ok: res.ok, status: res.status, count: clean.length };
}

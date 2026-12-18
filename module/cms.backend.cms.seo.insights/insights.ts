import { uaInfo, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

export type ReferrerCategory = "ai" | "search" | "social" | "web";
export type BotCategory = "search" | "ai" | "seo" | "bot";

export type ReferrerStat = {
  host: string;
  category: ReferrerCategory;
  visits: number;
  clients: number;
};

export type BacklinkStat = {
  referer: string;
  target: string;
  host: string;
  visits: number;
};

export type NotFoundStat = {
  path: string;
  hits: number;
  humanHits: number;
  botHits: number;
  kind: "internal" | "external" | "direct";
  topReferer: string;
  lastSeen: string;
};

export type CrawlerStat = {
  name: string;
  category: BotCategory;
  hits: number;
  urls: number;
};

export type LandingPageStat = {
  path: string;
  visits: number;
  clients: number;
  topSource: string;
};

export type UtmStat = {
  source: string;
  medium: string;
  campaign: string;
  visits: number;
  clients: number;
};

export type PageErrorStat = {
  path: string;
  source: string;
  message: string;
  hits: number;
  lastSeen: string;
};

export type SeoInsightsReport = {
  days: number;
  hasErrorReport: boolean;
  kpis: {
    pageViews: number;
    prevPageViews: number;
    uniqueClients: number;
    externalVisits: number;
    aiVisits: number;
    botHits: number;
    notFoundHits: number;
    scannerNotFoundHits: number;
  };
  referrers: ReferrerStat[];
  backlinks: BacklinkStat[];
  notFound: NotFoundStat[];
  crawlers: CrawlerStat[];
  landingPages: LandingPageStat[];
  utmCampaigns: UtmStat[];
  pageErrors: PageErrorStat[];
};

const AI_HOSTS = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|copilot\.microsoft\.com|gemini\.google\.com|you\.com|phind\.com|kagi\.com|mistral\.ai|deepseek\.com)$/i;
const SEARCH_HOSTS = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|ecosia\.org|qwant\.com|yahoo\.[a-z.]+|yandex\.[a-z.]+|baidu\.com|search\.brave\.com|startpage\.com|seznam\.cz|naver\.com)$/i;
const SOCIAL_HOSTS = /(^|\.)(linkedin\.com|lnkd\.in|t\.co|x\.com|twitter\.com|facebook\.com|fb\.com|l\.facebook\.com|m\.facebook\.com|instagram\.com|l\.instagram\.com|bsky\.app|reddit\.com|youtube\.com|youtu\.be|pinterest\.[a-z.]+|threads\.net|tiktok\.com|mastodon\.[a-z.]+|xing\.com)$/i;

const KNOWN_BOTS: { pattern: RegExp; name: string; category: BotCategory }[] = [
  { pattern: /Googlebot|Google-InspectionTool/i, name: "Googlebot", category: "search" },
  { pattern: /bingbot|msnbot/i, name: "Bingbot", category: "search" },
  { pattern: /Applebot/i, name: "Applebot", category: "search" },
  { pattern: /DuckDuckBot/i, name: "DuckDuckBot", category: "search" },
  { pattern: /YandexBot/i, name: "YandexBot", category: "search" },
  { pattern: /Baiduspider/i, name: "Baiduspider", category: "search" },
  { pattern: /SeznamBot/i, name: "SeznamBot", category: "search" },
  { pattern: /PetalBot/i, name: "PetalBot", category: "search" },
  { pattern: /OAI-SearchBot/i, name: "OAI-SearchBot", category: "ai" },
  { pattern: /ChatGPT-User/i, name: "ChatGPT-User", category: "ai" },
  { pattern: /GPTBot/i, name: "GPTBot", category: "ai" },
  { pattern: /ClaudeBot|Claude-Web|anthropic-ai/i, name: "ClaudeBot", category: "ai" },
  { pattern: /PerplexityBot|Perplexity-User/i, name: "PerplexityBot", category: "ai" },
  { pattern: /Google-Extended/i, name: "Google-Extended", category: "ai" },
  { pattern: /Meta-ExternalAgent|FacebookBot/i, name: "Meta-ExternalAgent", category: "ai" },
  { pattern: /Bytespider/i, name: "Bytespider", category: "ai" },
  { pattern: /Amazonbot/i, name: "Amazonbot", category: "ai" },
  { pattern: /CCBot/i, name: "CCBot", category: "ai" },
  { pattern: /AhrefsBot/i, name: "AhrefsBot", category: "seo" },
  { pattern: /SemrushBot/i, name: "SemrushBot", category: "seo" },
  { pattern: /MJ12bot/i, name: "MJ12bot", category: "seo" },
  { pattern: /DotBot/i, name: "DotBot", category: "seo" },
  { pattern: /Screaming Frog/i, name: "Screaming Frog", category: "seo" },
];

const IGNORE_PATH = /^\/(?:api\/|dbFile\/|m(?:\.[^/]+)?\/|module\/|qino\/|[^/]+\/backend(?:\/|$)|backend(?:\/|$)|robots\.txt$|sitemap\.xml$|llms\.txt$|favicon\.ico$|csp-error$)|\.((?:css|js|mjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|pdf|zip|xml|txt|json))$/i;

const SCANNER_404 = /^\/(?:wp-(?:admin|login|content|includes|json)|xmlrpc\.php|phpmyadmin|pma|cgi-bin|\.env|\.git|\.svn|\.hg|\.DS_Store|vendor\/phpunit|actuator|adminer|boaform|solr|telescope|debug\/|config\.)|\.(?:php|asp|aspx|jsp|cgi|sql|bak|old|orig|swp|ini|env|yml|yaml)$/i;

/** Classifies an external hostname into AI, Search, Social or Web. */
export function classifyReferrer(host: string): ReferrerCategory {
  if (AI_HOSTS.test(host)) return "ai";
  if (SEARCH_HOSTS.test(host)) return "search";
  if (SOCIAL_HOSTS.test(host)) return "social";
  return "web";
}

/** Identifies known search/AI/SEO crawlers or generic bots from a User-Agent string. */
export function classifyCrawler(ua: string): { name: string; category: BotCategory } | undefined {
  if (!ua) return undefined;
  for (const b of KNOWN_BOTS) {
    if (b.pattern.test(ua)) return { name: b.name, category: b.category };
  }
  if (uaInfo(ua).bot) return { name: "Other bots", category: "bot" };
  return undefined;
}

/** Whether a 404 pathname looks like automated vulnerability scanner noise. */
export function isScannerNoise(path: string): boolean {
  return SCANNER_404.test(path);
}

function parseUrlSafe(raw: string): URL | undefined {
  if (!raw) return undefined;
  try { return new URL(raw); } catch { return undefined; }
}

function cleanHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function isOwnHost(host: string, ownHost: string): boolean {
  const a = cleanHost(host), b = cleanHost(ownHost);
  return !!b && (a === b || a.endsWith("." + b));
}

function normalizePath(pathname: string): string {
  const clean = pathname.replace(/\/+/g, "/");
  return clean.length > 1 ? clean.replace(/\/+$/, "") : "/";
}

function stripAppUrl(pathname: string, appUrl: string): string {
  const norm = normalizePath(pathname);
  if (!appUrl || appUrl === "/") return norm;
  const prefix = appUrl.replace(/\/+$/, "");
  if (norm === prefix) return "/";
  return norm.startsWith(prefix + "/") ? norm.slice(prefix.length) : norm;
}

/** Computes first-party SEO insights from Qino's `log` and `m_error_report` tables. */
export async function runSeoInsights(
  app: App,
  options: { days?: number; host?: string; appUrl?: string } = {},
): Promise<SeoInsightsReport> {
  const days = Math.max(1, Math.min(365, Number(options.days) || 30));
  const appUrl = options.appUrl ?? "/";
  const isIgnored = (pathname: string) => IGNORE_PATH.test(stripAppUrl(pathname, appUrl));
  const now = unixTime();
  const since = now - days * 86_400;
  const prevSince = since - days * 86_400;
  const sinceIso = new Date(since * 1000).toISOString().slice(0, 19).replace("T", " ");

  let ownHost = options.host ?? "";
  if (!ownHost) {
    const coreUrl = String(await app.settings.core.url ?? "").trim();
    ownHost = parseUrlSafe(coreUrl)?.hostname ?? "";
  }

  // 1. Aggregated user-agent query (crawlers vs humans) + previous period count
  const [uaRows, refRows, urlRows, prevRows] = await Promise.all([
    app.db.query`
      SELECT ua.user_agent AS ua, COUNT(*) AS hits, COUNT(DISTINCT l.url_id) AS urls
      FROM log l
      LEFT JOIN log_user_agent ua ON ua.id = l.user_agent_id
      WHERE l.time >= ${since}
      GROUP BY l.user_agent_id
      ORDER BY hits DESC
      LIMIT 500
    `,
    app.db.query`
      SELECT r.url AS referer, u.url AS target, ua.user_agent AS ua,
             COUNT(*) AS visits, COUNT(DISTINCT l.client_id) AS clients
      FROM log l
      JOIN log_url r ON r.id = l.referer_id
      JOIN log_url u ON u.id = l.url_id
      LEFT JOIN log_user_agent ua ON ua.id = l.user_agent_id
      WHERE l.time >= ${since} AND r.url <> ''
      GROUP BY l.referer_id, l.url_id, l.user_agent_id
      ORDER BY visits DESC
      LIMIT 1500
    `,
    app.db.query`
      SELECT u.url AS target, ua.user_agent AS ua,
             COUNT(*) AS visits, COUNT(DISTINCT l.client_id) AS clients
      FROM log l
      JOIN log_url u ON u.id = l.url_id
      LEFT JOIN log_user_agent ua ON ua.id = l.user_agent_id
      WHERE l.time >= ${since} AND u.url <> ''
      GROUP BY l.url_id, l.user_agent_id
      ORDER BY visits DESC
      LIMIT 1500
    `,
    app.db.query`
      SELECT u.url AS target, ua.user_agent AS ua, COUNT(*) AS visits
      FROM log l
      JOIN log_url u ON u.id = l.url_id
      LEFT JOIN log_user_agent ua ON ua.id = l.user_agent_id
      WHERE l.time >= ${prevSince} AND l.time < ${since} AND u.url <> ''
      GROUP BY l.url_id, l.user_agent_id
      ORDER BY visits DESC
      LIMIT 1500
    `,
  ]);

  // Crawlers
  const crawlerMap = new Map<string, CrawlerStat>();
  let botHits = 0;
  for (const row of uaRows) {
    const crawler = classifyCrawler(String(row.ua ?? ""));
    if (!crawler) continue;
    const hits = Number(row.hits ?? 0);
    const urls = Number(row.urls ?? 0);
    botHits += hits;
    const prev = crawlerMap.get(crawler.name);
    if (prev) { prev.hits += hits; prev.urls += urls; }
    else crawlerMap.set(crawler.name, { name: crawler.name, category: crawler.category, hits, urls });
  }
  const crawlers = [...crawlerMap.values()]
    .sort((a, b) => (a.name === "Other bots" ? 1 : 0) - (b.name === "Other bots" ? 1 : 0) || b.hits - a.hits)
    .slice(0, 15);

  // Page views + UTM campaigns (human, non-asset, non-backend)
  let pageViews = 0;
  let uniqueClients = 0;
  const utmMap = new Map<string, UtmStat>();
  for (const row of urlRows) {
    if (classifyCrawler(String(row.ua ?? ""))) continue;
    const parsed = parseUrlSafe(String(row.target ?? ""));
    if (!parsed) continue;
    if (!ownHost) ownHost = parsed.hostname;
    if (isIgnored(parsed.pathname)) continue;
    const visits = Number(row.visits ?? 0);
    const clients = Number(row.clients ?? 0);
    pageViews += visits;
    uniqueClients += clients;

    const src = parsed.searchParams.get("utm_source")?.trim();
    if (src) {
      const med = parsed.searchParams.get("utm_medium")?.trim() ?? "";
      const camp = parsed.searchParams.get("utm_campaign")?.trim() ?? "";
      const key = `${src}\0${med}\0${camp}`;
      const prev = utmMap.get(key);
      if (prev) { prev.visits += visits; prev.clients += clients; }
      else utmMap.set(key, { source: src, medium: med, campaign: camp, visits, clients });
    }
  }

  let prevPageViews = 0;
  for (const row of prevRows) {
    if (classifyCrawler(String(row.ua ?? ""))) continue;
    const parsed = parseUrlSafe(String(row.target ?? ""));
    if (!parsed || isIgnored(parsed.pathname)) continue;
    prevPageViews += Number(row.visits ?? 0);
  }

  // External referrers, AI traffic, active backlinks, landing pages
  const refHostMap = new Map<string, ReferrerStat>();
  const backlinkMap = new Map<string, BacklinkStat>();
  const landingMap = new Map<string, { visits: number; clients: number; sources: Map<string, number> }>();
  let externalVisits = 0;
  let aiVisits = 0;

  for (const row of refRows) {
    if (classifyCrawler(String(row.ua ?? ""))) continue;
    const refUrl = parseUrlSafe(String(row.referer ?? ""));
    const targetUrl = parseUrlSafe(String(row.target ?? ""));
    if (!refUrl || !targetUrl) continue;
    if (isIgnored(targetUrl.pathname)) continue;
    if (isOwnHost(refUrl.hostname, ownHost || targetUrl.hostname)) continue;

    const host = cleanHost(refUrl.hostname);
    const category = classifyReferrer(host);
    const visits = Number(row.visits ?? 0);
    const clients = Number(row.clients ?? 0);
    const targetPath = normalizePath(targetUrl.pathname);

    externalVisits += visits;
    if (category === "ai") aiVisits += visits;

    const prevHost = refHostMap.get(host);
    if (prevHost) { prevHost.visits += visits; prevHost.clients += clients; }
    else refHostMap.set(host, { host, category, visits, clients });

    // Concrete external page backlink (skip bare search engines and scanner probes)
    if (category !== "search" && refUrl.pathname && refUrl.pathname !== "/" && !isScannerNoise(refUrl.pathname)) {
      const cleanRef = refUrl.origin + refUrl.pathname;
      const bKey = `${cleanRef}\0${targetPath}`;
      const prevB = backlinkMap.get(bKey);
      if (prevB) prevB.visits += visits;
      else backlinkMap.set(bKey, { referer: cleanRef, target: targetPath, host, visits });
    }

    const lp = landingMap.get(targetPath) ?? { visits: 0, clients: 0, sources: new Map() };
    lp.visits += visits;
    lp.clients += clients;
    lp.sources.set(host, (lp.sources.get(host) ?? 0) + visits);
    landingMap.set(targetPath, lp);
  }

  const referrers = [...refHostMap.values()].sort((a, b) => b.visits - a.visits).slice(0, 20);
  const backlinks = [...backlinkMap.values()].sort((a, b) => b.visits - a.visits).slice(0, 15);
  const landingPages: LandingPageStat[] = [...landingMap.entries()]
    .map(([path, v]) => {
      let topSource = "", topCount = 0;
      for (const [s, c] of v.sources) if (c > topCount) { topSource = s; topCount = c; }
      return { path, visits: v.visits, clients: v.clients, topSource };
    })
    .sort((a, b) => b.visits - a.visits)
    .slice(0, 15);
  const utmCampaigns = [...utmMap.values()].sort((a, b) => b.visits - a.visits).slice(0, 15);

  // 2. 404 & technical errors from m_error_report (graceful if error_report module isn't installed)
  let hasErrorReport = true;
  let notFoundHits = 0;
  let scannerNotFoundHits = 0;
  const notFound: NotFoundStat[] = [];
  const pageErrors: PageErrorStat[] = [];

  try {
    const [rows404, errRows] = await Promise.all([
      app.db.query`
        SELECT file, referer, bot, COUNT(*) AS hits, MAX(time) AS last_seen
        FROM m_error_report
        WHERE source = '404' AND time >= ${sinceIso}
        GROUP BY file, referer, bot
        ORDER BY hits DESC
        LIMIT 1000
      `,
      app.db.query`
        SELECT request, file, source, message, COUNT(*) AS hits, MAX(time) AS last_seen
        FROM m_error_report
        WHERE source NOT IN ('404', 'csp', 'suspicious') AND time >= ${sinceIso}
        GROUP BY request, source, message
        ORDER BY hits DESC
        LIMIT 15
      `,
    ]);

    const nfMap = new Map<string, {
      hits: number; humanHits: number; botHits: number;
      internalRefs: Map<string, number>; externalRefs: Map<string, number>; lastSeen: string;
    }>();

    for (const r of rows404) {
      const path = normalizePath(String(r.file ?? "").trim() || "/");
      const rel = stripAppUrl(path, appUrl);
      const hits = Number(r.hits ?? 0);
      if (isScannerNoise(rel)) {
        scannerNotFoundHits += hits;
        continue;
      }
      if (IGNORE_PATH.test(rel)) continue;
      notFoundHits += hits;
      const isBot = !!Number(r.bot ?? 0);
      const ref = String(r.referer ?? "").trim();
      const lastSeen = String(r.last_seen ?? "");

      const entry = nfMap.get(path) ?? {
        hits: 0, humanHits: 0, botHits: 0,
        internalRefs: new Map(), externalRefs: new Map(), lastSeen: "",
      };
      entry.hits += hits;
      if (isBot) entry.botHits += hits; else entry.humanHits += hits;
      if (lastSeen > entry.lastSeen) entry.lastSeen = lastSeen;
      if (ref) {
        const refUrl = parseUrlSafe(ref);
        if (refUrl && isOwnHost(refUrl.hostname, ownHost)) {
          entry.internalRefs.set(ref, (entry.internalRefs.get(ref) ?? 0) + hits);
        } else if (refUrl) {
          entry.externalRefs.set(ref, (entry.externalRefs.get(ref) ?? 0) + hits);
        }
      }
      nfMap.set(path, entry);
    }

    const pickTop = (m: Map<string, number>) => {
      let best = "", bestC = 0;
      for (const [k, c] of m) if (c > bestC) { best = k; bestC = c; }
      return best;
    };

    for (const [path, v] of nfMap) {
      const intRef = pickTop(v.internalRefs);
      const extRef = pickTop(v.externalRefs);
      const kind = intRef ? "internal" : extRef ? "external" : "direct";
      notFound.push({
        path,
        hits: v.hits,
        humanHits: v.humanHits,
        botHits: v.botHits,
        kind,
        topReferer: intRef || extRef,
        lastSeen: v.lastSeen,
      });
    }
    // Prioritize internal broken links & external broken backlinks, then human hits
    const kindRank = { internal: 0, external: 1, direct: 2 };
    notFound.sort((a, b) => kindRank[a.kind] - kindRank[b.kind] || b.humanHits - a.humanHits || b.hits - a.hits);
    notFound.splice(25);

    for (const r of errRows) {
      const reqUrl = parseUrlSafe(String(r.request ?? "").trim());
      const path = reqUrl ? normalizePath(reqUrl.pathname) : (String(r.file ?? "").trim() || "/");
      pageErrors.push({
        path,
        source: String(r.source ?? ""),
        message: String(r.message ?? "").slice(0, 140),
        hits: Number(r.hits ?? 0),
        lastSeen: String(r.last_seen ?? ""),
      });
    }
  } catch {
    hasErrorReport = false;
  }

  return {
    days,
    hasErrorReport,
    kpis: {
      pageViews,
      prevPageViews,
      uniqueClients,
      externalVisits,
      aiVisits,
      botHits,
      notFoundHits,
      scannerNotFoundHits,
    },
    referrers,
    backlinks,
    notFound,
    crawlers,
    landingPages,
    utmCampaigns,
    pageErrors,
  };
}

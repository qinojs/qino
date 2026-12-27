import { ApiError } from "@qino/qino";

/** Known meta-tag verifications and platform ownership tags. */
export const META_PRESETS = [
  // Search engines & webmaster tools
  { key: "google-site-verification", label: "Google Search Console", group: "search", placeholder: "Verification code or full <meta> tag", url: "https://search.google.com/search-console" },
  { key: "msvalidate.01", label: "Bing Webmaster Tools", group: "search", placeholder: "32-character hex code", url: "https://www.bing.com/webmasters" },
  { key: "yandex-verification", label: "Yandex Webmaster", group: "search", placeholder: "Verification code", url: "https://webmaster.yandex.com/" },
  { key: "baidu-site-verification", label: "Baidu Webmaster", group: "search", placeholder: "Verification code", url: "https://ziyuan.baidu.com/" },
  { key: "naver-site-verification", label: "Naver Search Advisor", group: "search", placeholder: "Verification code", url: "https://searchadvisor.naver.com/" },
  { key: "seznam-wmt", label: "Seznam Webmaster", group: "search", placeholder: "Verification code", url: "https://reporter.seznam.cz/wm/" },
  { key: "360-site-verification", label: "360 Search (Haosou)", group: "search", placeholder: "Verification code", url: "https://zhanzhang.so.com/" },
  { key: "sogou_site_verification", label: "Sogou Webmaster", group: "search", placeholder: "Verification code", url: "https://zhanzhang.sogou.com/" },
  // SEO audit tools
  { key: "ahrefs-site-verification", label: "Ahrefs Webmaster Tools", group: "audit", placeholder: "Verification code", url: "https://ahrefs.com/webmaster-tools" },
  // Social & brand ownership
  { key: "facebook-domain-verification", label: "Meta / Facebook Domain", group: "social", placeholder: "Verification code", url: "https://business.facebook.com/settings/owned-domains" },
  { key: "p:domain_verify", label: "Pinterest", group: "social", placeholder: "Verification code", url: "https://www.pinterest.com/settings/claim" },
  { key: "tiktok-developers-site-verification", label: "TikTok Developers", group: "social", placeholder: "Verification code", url: "https://developers.tiktok.com/" },
  { key: "twitter:site", label: "X / Twitter (@handle)", group: "social", placeholder: "@example", url: "" },
  { key: "fediverse:creator", label: "Mastodon / Fediverse Creator", group: "social", placeholder: "@you@mastodon.social", url: "" },
  { key: "apple-itunes-app", label: "Apple Smart App Banner", group: "social", placeholder: "app-id=123456789", url: "" },
  // Ads, affiliate & trust
  { key: "google-adsense-account", label: "Google AdSense", group: "monetization", placeholder: "ca-pub-0000000000000000", url: "https://www.google.com/adsense/" },
  { key: "impact-site-verification", label: "Impact Affiliate", group: "monetization", placeholder: "Verification value", url: "https://app.impact.com/" },
  { key: "fo-verify", label: "FlexOffers", group: "monetization", placeholder: "Verification code", url: "https://www.flexoffers.com/" },
  { key: "tradetracker-site-verification", label: "TradeTracker", group: "monetization", placeholder: "Verification code", url: "https://tradetracker.com/" },
  { key: "verify-admitad", label: "Admitad", group: "monetization", placeholder: "Verification code", url: "https://www.admitad.com/" },
  { key: "norton-safeweb-site-verification", label: "Norton Safe Web", group: "trust", placeholder: "Verification code", url: "https://safeweb.norton.com/" },
  { key: "wot-verification", label: "WOT (Web of Trust)", group: "trust", placeholder: "Verification code", url: "https://www.mywot.com/" },
] as const;

/** Common verification and standard files served below the app root. */
export const FILE_PRESETS = [
  { path: "googleXXXXXXXX.html", label: "Google Search Console HTML", template: "google-site-verification: googleXXXXXXXX.html" },
  { path: "BingSiteAuth.xml", label: "BingSiteAuth.xml", template: '<?xml version="1.0"?>\n<users>\n\t<user>YOUR_CODE</user>\n</users>\n' },
  { path: "yandex_XXXXXXXX.html", label: "Yandex HTML", template: '<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head><body>Verification: XXXXXXXX</body></html>\n' },
  { path: "baidu_verify_XXXXXXXX.html", label: "Baidu HTML", template: "XXXXXXXX" },
  { path: "naverXXXXXXXX.html", label: "Naver HTML", template: "naver-site-verification: naverXXXXXXXX.html" },
  { path: "pinterest-XXXXXXXX.html", label: "Pinterest HTML", template: '<!DOCTYPE html><html><head><meta name="p:domain_verify" content="XXXXXXXX"/></head><body></body></html>\n' },
  { path: ".well-known/security.txt", label: "security.txt (RFC 9116)", template: `Contact: mailto:security@example.com\nExpires: ${new Date(Date.now() + 365 * 864e5).toISOString()}\n` },
  { path: ".well-known/atproto-did", label: "Bluesky Handle (atproto-did)", template: "did:plc:xxxxxxxxxxxxxxxxxxxxxxxx" },
  { path: ".well-known/apple-developer-merchantid-domain-association", label: "Apple Pay / Stripe Domain", template: "" },
  { path: ".well-known/brave-rewards-verification.txt", label: "Brave Creators", template: "" },
  { path: ".well-known/gpc.json", label: "Global Privacy Control (gpc.json)", template: '{\n  "gpc": true,\n  "lastUpdate": "2026-01-01"\n}\n' },
  { path: ".well-known/mta-sts.txt", label: "MTA-STS Policy", template: "version: STSv1\nmode: testing\nmx: mail.example.com\nmax_age: 86400\n" },
  { path: ".well-known/assetlinks.json", label: "Android App Links (assetlinks.json)", template: '[\n  {\n    "relation": ["delegate_permission/common.handle_all_urls"],\n    "target": { "namespace": "android_app", "package_name": "com.example.app", "sha256_cert_fingerprints": [] }\n  }\n]\n' },
  { path: ".well-known/apple-app-site-association", label: "iOS Universal Links (AASA)", template: '{\n  "applinks": { "details": [] }\n}\n' },
  { path: "ads.txt", label: "Google AdSense / ads.txt", template: "google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0\n" },
  { path: "app-ads.txt", label: "app-ads.txt", template: "" },
  { path: "sellers.json", label: "IAB sellers.json", template: '{\n  "sellers": []\n}\n' },
  { path: "humans.txt", label: "humans.txt", template: "/* TEAM */\nName:\nSite:\n" },
] as const;

/** Known AI crawlers for quick robots.txt rules. */
export const AI_CRAWLERS = [
  { agent: "GPTBot", label: "OpenAI Training (GPTBot)", kind: "training" },
  { agent: "OAI-SearchBot", label: "OpenAI Search (OAI-SearchBot)", kind: "search" },
  { agent: "ChatGPT-User", label: "ChatGPT Browsing (ChatGPT-User)", kind: "search" },
  { agent: "ClaudeBot", label: "Anthropic Training (ClaudeBot)", kind: "training" },
  { agent: "Claude-SearchBot", label: "Anthropic Search (Claude-SearchBot)", kind: "search" },
  { agent: "PerplexityBot", label: "Perplexity (PerplexityBot)", kind: "search" },
  { agent: "Google-Extended", label: "Google Gemini Training (Google-Extended)", kind: "training" },
  { agent: "Applebot-Extended", label: "Apple AI Training (Applebot-Extended)", kind: "training" },
  { agent: "Meta-ExternalAgent", label: "Meta AI (Meta-ExternalAgent)", kind: "training" },
  { agent: "CCBot", label: "Common Crawl (CCBot)", kind: "training" },
  { agent: "Bytespider", label: "ByteDance / TikTok (Bytespider)", kind: "training" },
  { agent: "Amazonbot", label: "Amazon (Amazonbot)", kind: "training" },
] as const;

const META_NAME = /^[a-zA-Z0-9._:-]{1,128}$/;
const FILE_PATH = /^[a-zA-Z0-9._/-]{1,200}$/;
const LINK_REL = /^[a-zA-Z][a-zA-Z0-9-]{0,63}$/;
const INDEXNOW_KEY = /^[a-zA-Z0-9-]{8,128}$/;

/** Validates a `<meta name="…">` key. */
export function isValidMetaName(name: string): boolean {
  return META_NAME.test(name);
}

/** Accepts either a plain verification token or a pasted `<meta … content="…">` tag and returns the content. */
export function extractMetaContent(input: string): string {
  const trimmed = input.trim();
  if (!trimmed.startsWith("<")) return trimmed;
  const match = trimmed.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? trimmed).trim();
}

/** Normalizes and validates a relative path for `seo.files`. Rejects traversal, empty or unsafe paths. */
export function normalizeFilePath(raw: string): string {
  const path = raw.trim().replace(/^\/+/, "");
  if (!path || !FILE_PATH.test(path) || path.includes("..") || path.includes("//") || path.endsWith("/")) {
    throw new ApiError(422, `Invalid file path: "${raw}"`);
  }
  return path;
}

/** Content-Type for a served verification/standard file based on extension. */
export function fileContentType(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
  if (lower.endsWith(".xml")) return "application/xml";
  if (lower.endsWith(".json") || lower.endsWith("apple-app-site-association")) return "application/json";
  return "text/plain";
}

/** Validates an IndexNow key (8-128 alphanumeric or hyphen characters). */
export function isValidIndexNowKey(key: string): boolean {
  return INDEXNOW_KEY.test(key);
}

/** Parses multiline `rel href` entries into valid `<link>` pairs. */
export function parseLinks(raw: string): { rel: string; href: string }[] {
  const out: { rel: string; href: string }[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const space = trimmed.search(/\s/);
    if (space < 1) continue;
    const rel = trimmed.slice(0, space);
    const href = trimmed.slice(space).trim();
    if (!LINK_REL.test(rel)) continue;
    if (!/^(https?:\/\/|\/)/i.test(href)) continue;
    out.push({ rel, href });
  }
  return out;
}

/** Extracts a single HTML attribute value from a tag string. */
export function htmlAttr(tag: string, name: string): string {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? "").trim();
}

export type DetectedSnippet =
  | { kind: "meta"; key: string; value: string; label: string }
  | { kind: "link"; rel: string; href: string; label: string }
  | { kind: "file"; path: string; content: string; label: string }
  | { kind: "service"; id: string; value: string; label: string };

/** Detects a meta tag, link tag, verification file or well-known token from arbitrary pasted text. */
export function detectVerificationSnippet(raw: string): DetectedSnippet | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return;

  // <meta name="..." content="..."> or <meta property="..." content="...">
  if (/^<meta\b/i.test(trimmed)) {
    const key = htmlAttr(trimmed, "name") || htmlAttr(trimmed, "property");
    const value = htmlAttr(trimmed, "content");
    if (key && value && isValidMetaName(key)) {
      return { kind: "meta", key, value, label: META_PRESETS.find((p) => p.key === key)?.label ?? key };
    }
  }

  // <link rel="..." href="...">
  if (/^<link\b/i.test(trimmed)) {
    const rel = htmlAttr(trimmed, "rel");
    const href = htmlAttr(trimmed, "href");
    if (LINK_REL.test(rel) && /^(https?:\/\/|\/)/i.test(href)) {
      return { kind: "link", rel, href, label: `link rel="${rel}"` };
    }
  }

  // Google HTML verification content or filename
  const gFile = trimmed.match(/^(?:google-site-verification:\s*)?(google[a-f0-9]{8,}\.html)$/i)?.[1];
  if (gFile) {
    return { kind: "file", path: gFile, content: `google-site-verification: ${gFile}`, label: "Google Search Console HTML" };
  }

  // BingSiteAuth.xml
  if (/<users>\s*<user>[a-f0-9]{16,64}<\/user>\s*<\/users>/i.test(trimmed)) {
    return { kind: "file", path: "BingSiteAuth.xml", content: trimmed, label: "BingSiteAuth.xml" };
  }

  // Bluesky atproto-did
  if (/^did:(?:plc|web):[a-zA-Z0-9._:%-]+$/.test(trimmed)) {
    return { kind: "file", path: ".well-known/atproto-did", content: trimmed, label: "Bluesky Handle (atproto-did)" };
  }

  // RFC 9116 security.txt
  if (/^Contact:\s*.+/im.test(trimmed) && /^Expires:\s*.+/im.test(trimmed)) {
    return { kind: "file", path: ".well-known/security.txt", content: trimmed + "\n", label: "security.txt" };
  }
}

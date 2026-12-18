import { $item, Access, ApiError, App, Ctx, hee, Output, s } from "@qino/qino";

import { bingInspectUrl, bingSubmitSitemap, syncBingWebmaster } from "./bing.ts";
import { gscInspectUrl, gscProperties, rankingOpportunities, rankingSummary, syncSearchConsole } from "./gsc.ts";
import { applyServices, detectServiceSnippet, extractServiceValue, serviceById } from "./services.ts";
import {
  detectVerificationSnippet,
  extractMetaContent,
  fileContentType,
  isValidIndexNowKey,
  isValidMetaName,
  normalizeFilePath,
  parseLinks,
} from "./verify.ts";

import type { ApiTree, EventDecls } from "@qino/qino";
import type { Jobs } from "@qino/qino/cron";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

export const cron = {
  gscSync: {
    every: "day",
    at: { hour: 4 },
    jitter: 2 * 60 * 60,
    run: async (app: App) => {
      if (String(await app.settings.seo.gsc?.property ?? "").trim()) {
        await syncSearchConsole(app).catch(() => {});
      }
      if (String(await app.settings.seo.bing?.siteUrl ?? "").trim()) {
        await syncBingWebmaster(app).catch(() => {});
      }
    },
  },
} satisfies Jobs;

const TTL = 3600;
const caches = new WeakMap<App, Map<string, { at: number; body: Promise<string> }>>();

export const settingsSchema = {
  properties: {
    blockIndexing: {
      type: "boolean",
      default: false,
      description: "Block search engines (Staging/Dev): sends X-Robots-Tag: noindex, nofollow and sets robots.txt to Disallow: /.",
    },
    structuredData: {
      type: "boolean",
      default: true,
      description: "Emit WebSite and Organization JSON-LD on the home page from identity settings and rel=me links.",
    },
    meta: {
      description: "Site-wide <meta> tags (name -> content), e.g. google-site-verification, msvalidate.01.",
      additionalProperties: { type: "string" },
    },
    files: {
      description: "Static verification and standard files served below the app root (path -> content).",
      additionalProperties: { type: "string" },
    },
    links: {
      type: "string",
      "x-multiline": true,
      description: "Site-wide <link> tags in <head>, one per line as `rel href` (e.g. `me https://mastodon.social/@you`).",
    },
    robots: {
      type: "string",
      "x-multiline": true,
      description: "Additional lines appended to robots.txt (e.g. AI crawler rules).",
    },
    llms: {
      type: "string",
      "x-multiline": true,
      description: "Content served at /llms.txt (leave empty to disable unless another module provides it).",
    },
    indexnow: {
      type: "string",
      description: "IndexNow key (8-128 alphanumeric/hyphen chars). Serves /<key>.txt automatically.",
    },
    services: {
      description: "Enabled external analytics, heatmap and marketing tag services (service id -> config value).",
      additionalProperties: { type: "string" },
    },
    titlePrefix: {
      type: "string",
      description: "Optional prefix prepended to page titles.",
    },
    titleSuffix: {
      type: "string",
      description: "Optional suffix appended to page titles.",
    },
    excludeLoggedIn: {
      type: "boolean",
      default: true,
      description: "Do not load analytics/tracking services for signed-in users.",
    },
    gsc: {
      description: "Google Search Console OAuth sync settings.",
      properties: {
        usrId: { type: "integer", description: "User id holding the Google OAuth grant." },
        account: { type: "string", description: "Google account id or email." },
        property: { type: "string", description: "Selected Search Console property (e.g. sc-domain:example.com)." },
        days: { type: "integer", default: 28, description: "Number of days to sync." },
        lastSync: { type: "integer", description: "Unix timestamp of last successful sync." },
        lastError: { type: "string", description: "Last sync error message, if any." },
        summary: { type: "string", description: "Cached JSON summary (trends, top queries, devices, countries, sitemaps)." },
      },
    },
    bing: {
      description: "Bing Webmaster Tools API sync settings (API key stored in core.keys['ssl.bing.com']).",
      properties: {
        siteUrl: { type: "string", description: "Site URL registered in Bing Webmaster Tools (e.g. https://example.com/)." },
        lastSync: { type: "integer", description: "Unix timestamp of last successful sync." },
        lastError: { type: "string", description: "Last sync error message, if any." },
        summary: { type: "string", description: "Cached JSON summary from Bing Webmaster Tools." },
      },
    },
  },
};

Object.assign(App.events, {
  "seo:robots": {
    description: "robots.txt is built; add rules.",
    data: s.object({ ctx: s.instance(Ctx).describe("The request."), base: s.string().describe("The site's base url."), lines: s.array(s.string()).describe("The lines so far; push yours.") }),
  },
  "seo:sitemap": {
    description: "sitemap.xml is built; add urls.",
    data: s.object({
      ctx: s.instance(Ctx).describe("The request."),
      base: s.string().describe("The site's base url."),
      urls: s.array(s.any()).describe("Push a url, or { url, lastmod?, image? }; url may map languages to urls."),
    }),
  },
  "seo:llms": {
    description: "llms.txt is built; add sections or lines.",
    data: s.object({
      ctx: s.instance(Ctx).describe("The request."),
      base: s.string().describe("The site's base url."),
      lines: s.array(s.string()).describe("The lines so far; push yours."),
    }),
  },
} satisfies EventDecls);

/** Clears the cached robots.txt, sitemap.xml and llms.txt responses for this app. */
export function invalidateCache(app: App): void {
  caches.delete(app);
}

/** Reads a dynamic string map setting (e.g. `meta`, `files`, `services`) from `app.settings.seo`. */
export async function readSeoMap(app: App, key: "meta" | "files" | "services"): Promise<Record<string, string>> {
  const branch = app.settings[$item].sub(["seo", key]);
  await branch.read();
  const out: Record<string, string> = {};
  for (const sub of branch.items()) {
    const val = String(await sub.proxy ?? "");
    if (sub.key && val.trim()) out[sub.key] = val;
  }
  return out;
}

async function setSeoMapEntry(app: App, map: "meta" | "files" | "services", key: string, value: string) {
  const item = app.settings[$item].sub(["seo", map]).item(key);
  if (value === "") await item.remove();
  else await item.set(value);
}

/** Validates, extracts and saves (or removes when empty) a site-wide `<meta>` tag. */
export async function saveMeta(app: App, rawKey: string, rawValue: string): Promise<{ name: string; value: string }> {
  const name = rawKey.trim();
  if (!isValidMetaName(name)) throw new Error(`Invalid meta name: "${name}"`);
  const value = extractMetaContent(rawValue);
  await setSeoMapEntry(app, "meta", name, value);
  return { name, value };
}

/** Validates and saves (or removes when empty) a static verification/standard file. */
export async function saveFile(app: App, rawPath: string, content: string): Promise<{ path: string }> {
  const path = normalizeFilePath(rawPath);
  await setSeoMapEntry(app, "files", path, content.trim() ? content : "");
  return { path };
}

/** Validates, extracts and saves (or removes when empty) an analytics/heatmap/marketing service. */
export async function saveService(app: App, id: string, rawValue: string): Promise<{ id: string; value: string }> {
  const def = serviceById(app, id);
  if (!def) throw new Error(`Unknown service: "${id}"`);
  const value = extractServiceValue(app, id, rawValue);
  if (value && !def.validate(value)) {
    throw new Error(`Invalid value for ${def.label}${def.hint ? ` (${def.hint})` : ""}.`);
  }
  await setSeoMapEntry(app, "services", id, value);
  return { id, value };
}

/** Detects a pasted verification tag, file, link or service snippet and persists it. */
export async function applyQuickPaste(app: App, snippet: string) {
  const detected = detectVerificationSnippet(snippet) ?? detectServiceSnippet(app, snippet);
  if (!detected) throw new Error("Could not recognize a supported verification tag, file, link or service snippet.");
  if (detected.kind === "meta") await setSeoMapEntry(app, "meta", detected.key, detected.value);
  else if (detected.kind === "file") await setSeoMapEntry(app, "files", normalizeFilePath(detected.path), detected.content);
  else if (detected.kind === "service") await setSeoMapEntry(app, "services", detected.id, detected.value);
  else if (detected.kind === "link") {
    const cur = String(await app.settings.seo.links ?? "").trim();
    const line = `${detected.rel} ${detected.href}`;
    if (!cur.includes(line)) await app.settings.seo.links(cur ? `${cur}\n${line}` : line);
  }
  return detected;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => route(ctx), { signal });
  app.on("html-ready", ({ ctx }) => applyHtml(ctx), { signal });
  app.on("respond", async ({ ctx }) => {
    if (await app.settings.seo.blockIndexing) {
      ctx.res.headers.set("X-Robots-Tag", "noindex, nofollow");
    }
  }, { signal });
}

function route(ctx: Ctx) {
  const path = ctx.req.appPath;
  if (path === "robots.txt") return serve(ctx, "text/plain", robots);
  if (path === "sitemap.xml") return serve(ctx, "application/xml", sitemap);
  if (path === "llms.txt") return serveLlms(ctx);
  if (!path || path.endsWith("/") || !path.includes(".")) return;
  return serveStatic(ctx, path);
}

async function serveStatic(ctx: Ctx, path: string) {
  const indexnow = String(await ctx.app.settings.seo.indexnow ?? "").trim();
  if (indexnow && isValidIndexNowKey(indexnow) && path === `${indexnow}.txt`) {
    throw new Output(indexnow, { headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": `public, max-age=${TTL}`,
    } });
  }
  const files = await readSeoMap(ctx.app, "files");
  if (!(path in files)) return;
  throw new Output(files[path], { headers: {
    "Content-Type": fileContentType(path) + "; charset=utf-8",
    "Cache-Control": `public, max-age=${TTL}`,
  } });
}

async function serveLlms(ctx: Ctx) {
  const body = await cached(ctx, (base) => llms(ctx, base));
  if (!body) return;
  throw new Output(body, { headers: {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": `public, max-age=${TTL}`,
  } });
}

async function llms(ctx: Ctx, base: string) {
  const custom = String(await ctx.app.settings.seo.llms ?? "").trim();
  const lines = custom ? [custom] : [];
  await ctx.app.fire("seo:llms", { ctx, base, lines });
  const body = lines.filter(Boolean).join("\n\n").trim();
  return body ? body + "\n" : "";
}

/** Answers from a per-app, per-base cache that expires after TTL seconds. */
function cached(ctx: Ctx, build: (base: string) => Promise<string>) {
  const base = ctx.req.url.origin + ctx.req.appUrl;
  const key = base + ctx.req.appPath;
  const cache = caches.getOrInsertComputed(ctx.app, () => new Map());
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > TTL * 1000) {
    hit = { at: Date.now(), body: build(base) };
    hit.body.catch(() => cache.delete(key));
    cache.set(key, hit);
  }
  return hit.body;
}

async function serve(ctx: Ctx, type: string, build: (ctx: Ctx, base: string) => Promise<string>) {
  throw new Output(await cached(ctx, (base) => build(ctx, base)), { headers: {
    "Content-Type": type + "; charset=utf-8",
    "Cache-Control": `public, max-age=${TTL}`,
  } });
}

/** Builds the complete robots.txt body (also usable for backend previews). */
export async function buildRobots(ctx: Ctx): Promise<string> {
  return robots(ctx, ctx.req.url.origin + ctx.req.appUrl);
}

/** Modules add rules through `seo:robots`. */
async function robots(ctx: Ctx, base: string) {
  if (await ctx.app.settings.seo.blockIndexing) {
    return "User-agent: *\nDisallow: /\n";
  }
  const { lines } = await ctx.app.fire("seo:robots", { ctx, base, lines: ["User-agent: *", "Allow: /"] });
  const extra = String(await ctx.app.settings.seo.robots ?? "").replaceAll("\r\n", "\n").trim();
  if (extra) lines.push("", extra);
  return `${lines.join("\n")}\n\nSitemap: ${base}sitemap.xml\n`;
}

type Entry = string | { url: string | Record<string, string>; lastmod?: number; image?: string };

/** Modules add entries through `seo:sitemap`: a URL, or `{ url, lastmod?, image? }` where `url` may map languages to URLs (hreflang). */
async function sitemap(ctx: Ctx, base: string) {
  const { urls } = await ctx.app.fire("seo:sitemap", { ctx, base, urls: [] as Entry[] });
  let items = "";
  for (const entry of urls) {
    const { url, lastmod, image } = typeof entry === "string" ? { url: entry } : entry;
    const langs = typeof url === "string" ? [] : Object.entries(url);
    const links = langs.length < 2 ? "" : langs.map(([lang, href]) => `<xhtml:link rel="alternate" hreflang="${hee(lang)}" href="${hee(href)}"/>`).join("")
      + `<xhtml:link rel="alternate" hreflang="x-default" href="${hee(langs[0][1])}"/>`;
    const extra = (lastmod && Number.isFinite(lastmod) && lastmod > 0 ? `<lastmod>${new Date(lastmod * 1000).toISOString()}</lastmod>` : "")
      + (image ? `<image:image><image:loc>${hee(image)}</image:loc></image:image>` : "") + links;
    for (const loc of typeof url === "string" ? [url] : Object.values(url)) items += `<url><loc>${hee(loc)}</loc>${extra}</url>\n`;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${items}</urlset>\n`;
}

/** Builds WebSite + Organization JSON-LD graph from `identity` settings and `rel=me` links. */
async function buildSiteJsonLd(ctx: Ctx, links: { rel: string; href: string }[]): Promise<Record<string, unknown> | undefined> {
  const id = ctx.app.settings.identity;
  if (!id) return undefined;
  const [name, alternateName, description, url, orgName, legalName, email, telephone] = await Promise.all([
    id.name,
    id.alternateName,
    id.description,
    id.url,
    id.organization?.name,
    id.organization?.legalName,
    id.contact?.email,
    id.contact?.telephone,
  ]);
  const siteName = String(name ?? "").trim();
  if (!siteName) return undefined;
  const rawUrl = String(url ?? "").trim();
  const siteUrl = rawUrl ? (rawUrl.endsWith("/") ? rawUrl : rawUrl + "/") : (ctx.req.url.origin + ctx.req.appUrl);
  const sameAs = links.filter((l) => l.rel === "me" && /^https?:\/\//i.test(l.href)).map((l) => l.href);

  const website: Record<string, unknown> = { "@type": "WebSite", "@id": `${siteUrl}#website`, name: siteName, url: siteUrl };
  if (alternateName) website.alternateName = String(alternateName).trim();
  if (description) website.description = String(description).trim();

  const org: Record<string, unknown> = {
    "@type": "Organization",
    "@id": `${siteUrl}#organization`,
    name: String(orgName ?? "").trim() || siteName,
    url: siteUrl,
  };
  if (legalName) org.legalName = String(legalName).trim();
  if (email) org.email = String(email).trim();
  if (telephone) org.telephone = String(telephone).trim();
  if (sameAs.length) org.sameAs = sameAs;
  website.publisher = { "@id": `${siteUrl}#organization` };

  return { "@graph": [website, org] };
}

/** Applies site-wide title affixes, verification meta/link tags, structured data and configured services. */
async function applyHtml(ctx: Ctx) {
  const set = ctx.app.settings.seo;
  const [meta, linksRaw, titlePrefix, titleSuffix, excludeLoggedIn, structuredData] = await Promise.all([
    readSeoMap(ctx.app, "meta"),
    set.links,
    set.titlePrefix,
    set.titleSuffix,
    set.excludeLoggedIn,
    set.structuredData,
  ]);

  const html = ctx.res.html;
  if (titlePrefix && !html.titlePrefix) html.titlePrefix = String(titlePrefix);
  if (titleSuffix && !html.titleSuffix) html.titleSuffix = String(titleSuffix);

  for (const [name, content] of Object.entries(meta)) {
    if (isValidMetaName(name) && !html.meta[name]) html.meta[name] = content.trim();
  }

  const parsedLinks = parseLinks(String(linksRaw ?? ""));
  for (const { rel, href } of parsedLinks) {
    html.link[href] ??= { rel };
  }

  if (ctx.res.status >= 400) return;

  const isHome = ctx.req.appPath === "" || ctx.req.appPath === ctx.lang || ctx.req.appPath === `${ctx.lang}/`;
  if (structuredData !== false && isHome) {
    const graph = await buildSiteJsonLd(ctx, parsedLinks);
    if (graph) {
      const json = JSON.stringify({ "@context": "https://schema.org", ...graph }, null, ctx.dev ? 2 : 0).replace(/</g, "\\u003c");
      html.head += `<script type=application/ld+json>${json}</script>\n`;
    }
  }

  if (excludeLoggedIn !== false && ctx.userId) return;
  applyServices(ctx, await readSeoMap(ctx.app, "services"));
}

/** Live-checks all served SEO endpoints (robots.txt, sitemap.xml, llms.txt, IndexNow, static files). */
export async function verifyLive(app: App, base: string) {
  const [blockIndexing, coreUrl, indexnow, files, meta, serviceValues] = await Promise.all([
    app.settings.seo.blockIndexing,
    app.settings.core.url,
    app.settings.seo.indexnow,
    readSeoMap(app, "files"),
    readSeoMap(app, "meta"),
    readSeoMap(app, "services"),
  ]);

  const check = async (path: string) => {
    const res = await app.fetch(new Request(base + path));
    const text = res.ok ? await res.text() : "";
    return { path, status: res.status, ok: res.ok, text };
  };

  const [robotsRes, sitemapRes, llmsRes] = await Promise.all([
    check("robots.txt"),
    check("sitemap.xml"),
    check("llms.txt"),
  ]);
  const sitemapUrls = (sitemapRes.text.match(/<loc>/g) ?? []).length;

  const key = String(indexnow ?? "").trim();
  const indexnowCheck = key && isValidIndexNowKey(key) ? await check(`${key}.txt`) : undefined;
  const fileChecks = await Promise.all(Object.keys(files).map(async (p) => {
    const r = await check(p);
    return { path: p, status: r.status, ok: r.ok };
  }));

  const robotsBlocked = /User-agent:\s*\*\s*\n(?:[^\n]*\n)*?Disallow:\s*\/\s*(?:\n|$)/i.test(robotsRes.text);

  return {
    base,
    coreUrl: String(coreUrl ?? "").trim(),
    blockIndexing: !!blockIndexing,
    robotsBlocked,
    robots: { ok: robotsRes.ok, status: robotsRes.status },
    sitemap: { ok: sitemapRes.ok, status: sitemapRes.status, urls: sitemapUrls },
    llms: { ok: llmsRes.ok, status: llmsRes.status },
    indexnow: indexnowCheck ? { key, ok: indexnowCheck.ok, status: indexnowCheck.status } : undefined,
    metaCount: Object.keys(meta).length,
    serviceCount: Object.keys(serviceValues).length,
    files: fileChecks,
  };
}

/** AI- and automation-ready API tree for managing and verifying SEO settings. */
export const api: ApiTree = {
  status: {
    get: {
      description: "Read current site-wide SEO settings (meta, files, services, robots, llms, indexnow, blockIndexing).",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        const set = ctx.app.settings.seo;
        const [meta, files, services, robots, llms, links, indexnow, blockIndexing, structuredData] = await Promise.all([
          readSeoMap(ctx.app, "meta"),
          readSeoMap(ctx.app, "files"),
          readSeoMap(ctx.app, "services"),
          set.robots,
          set.llms,
          set.links,
          set.indexnow,
          set.blockIndexing,
          set.structuredData,
        ]);
        return {
          blockIndexing: !!blockIndexing,
          structuredData: structuredData !== false,
          meta,
          files,
          services,
          robots: String(robots ?? ""),
          llms: String(llms ?? ""),
          links: String(links ?? ""),
          indexnow: String(indexnow ?? ""),
        };
      },
    },
  },
  verifyLive: {
    get: {
      description: "Live-check robots.txt, sitemap.xml (with URL count), llms.txt, IndexNow and verification files.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => verifyLive(ctx.app, ctx.req.url.origin + ctx.req.appUrl),
    },
  },
  quickPaste: {
    post: {
      description: "Auto-detect and activate any pasted verification tag, file, link or analytics/pixel snippet.",
      access: Access.SUPERUSER,
      input: s.object({ snippet: s.string() }),
      execute: async ({ snippet }: { snippet: string }, ctx) => {
        try { return { ok: true, detected: await applyQuickPaste(ctx.app, snippet) }; }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  setMeta: {
    post: {
      description: "Set or remove (empty value) a site-wide verification/ownership <meta> tag.",
      access: Access.SUPERUSER,
      input: s.object({ name: s.string(), value: s.string() }),
      execute: async ({ name, value }: { name: string; value: string }, ctx) => {
        try { return { ok: true, ...await saveMeta(ctx.app, name, value) }; }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  setFile: {
    post: {
      description: "Set or remove (empty content) a static verification or standard file under the app root.",
      access: Access.SUPERUSER,
      input: s.object({ path: s.string(), content: s.string() }),
      execute: async ({ path, content }: { path: string; content: string }, ctx) => {
        try { return { ok: true, ...await saveFile(ctx.app, path, content) }; }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  setService: {
    post: {
      description: "Set or remove (empty value) a built-in or registered analytics/heatmap/marketing service.",
      access: Access.SUPERUSER,
      input: s.object({ id: s.string(), value: s.string() }),
      execute: async ({ id, value }: { id: string; value: string }, ctx) => {
        try { return { ok: true, ...await saveService(ctx.app, id, value) }; }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  setRobots: {
    post: {
      description: "Set extra rules appended to robots.txt.",
      access: Access.SUPERUSER,
      input: s.object({ rules: s.string() }),
      execute: async ({ rules }: { rules: string }, ctx) => {
        await ctx.app.settings.seo.robots(rules.trim());
        invalidateCache(ctx.app);
        return { ok: true };
      },
    },
  },
  setLlms: {
    post: {
      description: "Set content served at /llms.txt (empty disables).",
      access: Access.SUPERUSER,
      input: s.object({ content: s.string() }),
      execute: async ({ content }: { content: string }, ctx) => {
        await ctx.app.settings.seo.llms(content.trim());
        invalidateCache(ctx.app);
        return { ok: true };
      },
    },
  },
  setBlockIndexing: {
    post: {
      description: "Enable or disable staging search-engine blocking (X-Robots-Tag + Disallow: /).",
      access: Access.SUPERUSER,
      input: s.object({ enabled: s.boolean() }),
      execute: async ({ enabled }: { enabled: boolean }, ctx) => {
        await ctx.app.settings.seo.blockIndexing(enabled);
        invalidateCache(ctx.app);
        return { ok: true, blockIndexing: enabled };
      },
    },
  },
  setupIndexNow: {
    post: {
      description: "Ensure an IndexNow key exists and is served at /<key>.txt.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        let key = String(await ctx.app.settings.seo.indexnow ?? "").trim();
        if (!isValidIndexNowKey(key)) {
          key = crypto.randomUUID().replaceAll("-", "");
          await ctx.app.settings.seo.indexnow(key);
        }
        return { ok: true, key, keyUrl: `${ctx.req.url.origin}${ctx.req.appUrl}${key}.txt` };
      },
    },
  },
  gscProperties: {
    get: {
      description: "List Google Search Console properties available to the connected Google account.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        try { return await gscProperties(ctx.app, { usrId: ctx.userId }); }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  gscSync: {
    post: {
      description: "Sync page-level clicks, impressions, CTR and average position from Google Search Console.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        try { return await syncSearchConsole(ctx.app); }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  bingSync: {
    post: {
      description: "Sync page-level stats, queries, sitemaps and backlinks from Bing Webmaster Tools.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        try { return await syncBingWebmaster(ctx.app); }
        catch (e) { throw new ApiError(422, (e as Error).message); }
      },
    },
  },
  rankingSummary: {
    get: {
      description: "Read aggregated ranking summary across Google and/or Bing (optional source: all|google|bing).",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        const src = String(ctx.req.query.source ?? "all");
        return await rankingSummary(ctx.app, src) ?? null;
      },
    },
  },
  opportunities: {
    get: {
      description: "List actionable SEO quick wins (traffic drops, low CTR, almost page 1) from synced ranking stats.",
      access: Access.SUPERUSER,
      execute: async (_input, ctx) => {
        const src = String(ctx.req.query.source ?? "all");
        return await rankingOpportunities(ctx.app, src);
      },
    },
  },
  bingSubmitSitemap: {
    post: {
      description: "Submit the site's sitemap URL to Bing Webmaster Tools.",
      access: Access.SUPERUSER,
      input: s.object({ feedUrl: s.optional(s.string()) }),
      execute: async ({ feedUrl }: { feedUrl?: string }, ctx) => {
        try {
          const url = feedUrl?.trim() || `${ctx.req.url.origin}${ctx.req.appUrl}sitemap.xml`;
          return await bingSubmitSitemap(ctx.app, url);
        } catch (e) {
          throw new ApiError(422, (e as Error).message);
        }
      },
    },
  },
  inspectUrl: {
    post: {
      description: "Live-inspect a URL's indexing status in Google Search Console or Bing Webmaster Tools.",
      access: Access.SUPERUSER,
      input: s.object({ url: s.string(), source: s.optional(s.string()) }),
      execute: async ({ url, source }: { url: string; source?: string }, ctx) => {
        try {
          return source === "bing" ? await bingInspectUrl(ctx.app, url) : await gscInspectUrl(ctx.app, url);
        } catch (e) {
          throw new ApiError(422, (e as Error).message);
        }
      },
    },
  },
};

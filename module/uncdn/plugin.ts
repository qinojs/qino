import * as nodePath from "node:path";
import { fs, Output, safeFetch, serveFile } from "@qino/qino";

import { DEFAULT_MAX_CACHE_BYTES, MAX_ASSET_BYTES, cacheByteLimit, uncdn } from "./mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, ResCsp, ResHtml } from "@qino/qino";

const { name } = manifest;

export const settingsSchema = {
  properties: {
    maxCacheBytes: {
      type: "integer",
      default: DEFAULT_MAX_CACHE_BYTES,
      minimum: MAX_ASSET_BYTES,
      description: "Maximum total cache size in bytes.",
    },
  },
};

const PROXY_PREFIX = "uncdn/";
const notFound = (reason: string) => new Output(reason, { status: 404 });
const SVG = "image/svg+xml";
const MEDIA_TYPES: Record<string, string> = {
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  json: "application/json",
  wasm: "application/wasm",
  woff2: "font/woff2",
  svg: SVG,
};

async function directorySize(path: string): Promise<number> {
  const entries = await fs.list(path).catch(() => []); // cache dir may not exist yet
  const sizes = await Promise.all(entries.map((e) =>
    e.isDirectory ? directorySize(`${path}${e.name}/`) : e.isFile ? fs.size(path + e.name) : 0));
  return sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0);
}

// Set the media type ourselves and cache forever (a proxy url is one immutable asset). `from` passes
// on what serveFile set (etag, range, length).
function cacheHeaders(type: string, from?: Headers) {
  const headers = new Headers(from);
  headers.set("Content-Type", type);
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  headers.set("X-Content-Type-Options", "nosniff");
  // an svg is served inline by the browser, so deny it everything but its own styles
  if (type === SVG) headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
  return headers;
}

async function fetchAndCache(app: App, url: string, filePath: string, cacheDir: string) {
  const res = await safeFetch(url); // SSRF-safe (also after redirects), with default timeout
  const tooBig = Number(res.headers.get("content-length")) > MAX_ASSET_BYTES;
  if (!res.ok || tooBig) {
    await res.body?.cancel();
    throw new Error(`fetch ${url} → ${tooBig ? "too large" : res.status}`);
  }
  const data = new Uint8Array(await res.arrayBuffer());
  if (data.byteLength > MAX_ASSET_BYTES) throw new Error(`fetch ${url} too large`);
  const maxCacheBytes = cacheByteLimit(await app.settings.uncdn.maxCacheBytes);
  if (await directorySize(cacheDir) + data.byteLength > maxCacheBytes) throw new Output("Cache full", { status: 507 });
  await fs.mkdir(nodePath.dirname(filePath));
  const partPath = `${filePath}.part-${crypto.randomUUID()}`;
  try {
    await fs.write(partPath, data);
    await fs.rename(partPath, filePath);
  } catch (error) {
    await fs.remove(partPath).catch(() => {});
    throw error;
  }
  return data;
}

type CspSources = Record<string, true>;
// https only: the proxy path has no scheme and is fetched as https; http origins are local anyway.
const origins = (s: CspSources) => Object.keys(s).filter(k => k.startsWith("https://"));
const mapSet = (set: Set<string>, fn: (value: string) => string) => new Set([...set].map(fn));
// A CSP source covers a url as a prefix only at a path boundary, so "https://cdn.example"
// does not cover "https://cdn.example.attacker.test/a.js".
const covers = (source: string, url: string) => url.startsWith(source) && (source.endsWith("/") || url[source.length] === "/");

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const cacheDir = app.modules.get(name)!.cache;
  const cacheRoot = nodePath.resolve(cacheDir) + nodePath.sep;
  const running = new Map<string, Promise<Uint8Array>>();
  const allowed = uncdn(app).origins; // sources pages declared via CSP — the only thing this proxy fetches

  // Served before routing — a cached asset is a static file and needs neither session nor database.
  app.on("request-start", ({ request, base }) => {
    const prefix = base + PROXY_PREFIX;
    if (!request.url.includes(prefix)) return;
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefix)) return; // this hook sees every request
    let rest: string;
    try { rest = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { return; }
    if (!rest) return;

    return (async () => {
      // decoded, a %3F or %23 would start a query or fragment the cache path does not keep
      const target = URL.parse("https://" + rest);
      if (!target || url.search || target.search || target.hash) throw notFound("Not allowed");
      const ext = rest.split(".").pop()!.toLowerCase();
      const type = Object.hasOwn(MEDIA_TYPES, ext) && MEDIA_TYPES[ext];
      const filePath = nodePath.resolve(cacheDir, target.hostname + target.pathname);
      if (!type || !filePath.startsWith(cacheRoot)) throw notFound("Not allowed");

      // streams and answers conditional requests; 404 is exactly the "not cached yet" case
      const hit = await serveFile(request, filePath);
      // ?? undefined: a 304 carries no body, and Output would turn a null one into "null"
      if (hit.status !== 404) throw new Output(hit.body ?? undefined, { status: hit.status, headers: cacheHeaders(type, hit.headers) });
      await hit.body?.cancel();

      // The CSP declaration is the whole permission — what no page asked for is never fetched.
      if (!allowed.values().some(o => covers(o, target.href))) throw notFound("Not cached");

      const pending = running.getOrInsertComputed(filePath, () =>
        fetchAndCache(app, target.href, filePath, cacheDir).finally(() => running.delete(filePath))
      );
      throw new Output(await pending, { headers: cacheHeaders(type) });
    })();
  }, { signal });

  app.on("html-ready", ({ ctx }) => {
    if (ctx.res.hasHtml) rewriteHtml(ctx.res.html, ctx.req.appUrl, ctx.res.csp, allowed);
  }, { signal });
}

// Rewrite assets to the proxy, only for origins declared in the CSP (script-src for scripts,
// style-src for styles). Relative fonts/images in proxied CSS go through the proxy by themselves.
// Declared sources are kept in `allowed` — only those are fetched.
export function rewriteHtml(html: ResHtml, appUrl: string, csp: ResCsp, allowed = new Set<string>()): void {
  const rewritten = new Set<string>();
  const rewriter = (src: CspSources) => {
    const allow = origins(src);
    for (const o of allow) allowed.add(o);
    return (url: string) => {
      if (!url.startsWith("https://") || /[?#]/.test(url)) return url;
      const hit = allow.find(p => covers(p, url));
      if (!hit) return url;
      rewritten.add(hit);
      return appUrl + PROXY_PREFIX + url.slice("https://".length);
    };
  };
  const rwScript = rewriter(csp["script-src"]), rwStyle = rewriter(csp["style-src"]);
  for (const [spec, url] of html.importMap) html.importMap.set(spec, rwScript(url));
  html.legacyScripts = mapSet(html.legacyScripts, rwScript);
  html.scripts       = mapSet(html.scripts, rwScript);
  html.styles        = mapSet(html.styles, rwStyle);
  // sheets with attributes and preloads; rebuilt to keep the order
  html.link = Object.fromEntries(Object.entries(html.link).map(([url, attr]) => [
    attr.rel === "modulepreload" || attr.as === "script" ? rwScript(url)
    : attr.rel === "stylesheet" || attr.rel === "preload" ? rwStyle(url) : url, attr]));

  // Remove origins now served locally, but only those rewritten here: others may still be used by
  // imports inside scripts.
  const strip = (src: CspSources, urls: string[]) => {
    for (const o of origins(src)) if (rewritten.has(o) && !urls.some(u => u.startsWith(o))) delete src[o];
  };
  strip(csp["script-src"], [...html.scripts, ...html.legacyScripts, ...html.importMap.values()]);
  strip(csp["style-src"], [...html.styles, ...Object.keys(html.link)]);
}

import { Access, Output } from "@qino/qino";

import type { ApiTree, App, Ctx } from "@qino/qino";

export const settingsSchema = {
  properties: {
    enabled: { type: "boolean", default: true, description: "Enable in-memory full-page HTML cache for anonymous GET requests." },
    ttl: { type: "integer", default: 300, minimum: 5, maximum: 86400, description: "Cache TTL in seconds." },
    maxEntries: { type: "integer", default: 500, minimum: 10, maximum: 10000, description: "Maximum number of cached pages per app." },
  },
};

const INVALIDATE_TABLES = new Set([
  "page", "page_text", "text", "text_lang", "page_url", "page_file", "page_redirect",
  "wp_term", "wp_term_node", "wp_comment", "wp_page_meta", "wp_field_group", "wp_field_value", "wp_product_review", "wp_page_password",
]);
const NO_CACHE_PATH = /(^|\/)(api|backend|dbFile|login|logout|register|account|system|cart|checkout)(\/|$)/i;
const HAS_POST_FORM = /<form\b[^>]*method\s*=\s*["']?post\b|cms\.cont\.login/i;

function weakEtag(body: string): string {
  let h = 2166136261;
  for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 16777619);
  return `W/"${body.length.toString(36)}-${(h >>> 0).toString(36)}"`;
}

const CSRF_MARK = "\0csrf\0";

/** Anonymous GET without query: no session-bound content beyond the csrf token. */
const cacheable = (ctx: Ctx) =>
  ctx.req.method === "GET" && !ctx.user && !ctx.req.url.search && !ctx.sess?.data.wpPassword() && !NO_CACHE_PATH.test(ctx.req.appPath);
const keyOf = (ctx: Ctx) => `${ctx.lang}:${ctx.req.url.pathname}`;
// A page with a visitor's own token must not be shared by proxies.
const cacheControl = (ttl: number, personal: boolean) => personal ? `private, max-age=${ttl}` : `public, max-age=${ttl}, s-maxage=${ttl}`;

// Per-App cache state (multi-tenant safe).
const caches = new WeakMap<App, Map<string, Entry>>();
type Entry = { body: string; etag: string; personal: boolean; csp: [string, string][]; expires: number };
// The csp the page was rendered with: on a hit, core sets one that lacks its sources and hashes.
const hits = new WeakMap<Ctx, [string, string][]>();
const storeOf = (app: App) => caches.getOrInsertComputed(app, () => new Map());

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const clear = () => storeOf(app).clear();

  // Serve cached HTML early in route for anonymous GET without query params or unlocked password sessions.
  app.on("route", async ({ ctx }) => {
    if (!cacheable(ctx)) return;
    if (!await app.settings["wp.cache"].enabled) return;

    const key = keyOf(ctx);
    const map = storeOf(app);
    const entry = map.get(key);
    if (!entry) return;
    if (entry.expires <= Date.now()) {
      map.delete(key);
      return;
    }
    // Refresh LRU order.
    map.delete(key);
    map.set(key, entry);
    const body = entry.personal ? entry.body.replaceAll(CSRF_MARK, ctx.csrfToken) : entry.body;
    const etag = entry.personal ? weakEtag(body) : entry.etag;
    const headers = {
      "Cache-Control": cacheControl(Math.max(1, Math.floor((entry.expires - Date.now()) / 1000)), entry.personal),
      "ETag": etag,
      "X-WP-Cache": "HIT",
    };
    hits.set(ctx, entry.csp);
    if (ctx.req.headers.get("if-none-match") === etag) throw new Output("", { status: 304, headers });
    throw new Output(body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...headers } });
  }, { signal });

  // Store rendered HTML for anonymous 200 responses (never cache private/no-store or password-unlocked sessions).
  app.on("respond", async ({ ctx }) => {
    const res = ctx.res;
    const csp = hits.get(ctx);
    if (csp) return csp.forEach(([name, value]) => res.headers.set(name, value));
    if (!cacheable(ctx)) return;
    if (/no-store|private/i.test(res.headers.get("Cache-Control") ?? "")) return;
    if (res.status !== 200 || typeof res.body !== "string") return;
    if (!res.headers.get("Content-Type")?.includes("text/html") || HAS_POST_FORM.test(res.body)) return;

    const set = app.settings["wp.cache"];
    if (!await set.enabled) return;

    const ttl = Math.max(5, Number(await set.ttl) || 300);
    const max = Math.max(10, Number(await set.maxEntries) || 500);
    const map = storeOf(app);
    const key = keyOf(ctx);
    if (map.size >= max && !map.has(key)) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    // The page carries this visitor's csrf token (page data, forms): stored as a mark, every hit gets its own.
    const token = ctx.sess?.data.core.csrfToken() as string | undefined;
    const personal = !!token && res.body.includes(token);
    const etag = weakEtag(res.body);
    map.set(key, {
      body: personal ? res.body.replaceAll(token, CSRF_MARK) : res.body,
      etag,
      personal,
      csp: [...res.headers].filter(([name]) => name.startsWith("content-security-policy")),
      expires: Date.now() + ttl * 1000,
    });
    res.headers.set("Cache-Control", cacheControl(ttl, personal));
    res.headers.set("ETag", etag);
    res.headers.set("X-WP-Cache", "MISS");
  }, { signal });

  // Invalidate cache when CMS tables change (qg_setting only on update/delete: SettingItem inserts lazily on read).
  const onMutate = (e: { table: { name: string } }) => {
    if (INVALIDATE_TABLES.has(e.table.name)) clear();
  };
  const onChange = (e: { table: { name: string } }) => {
    if (e.table.name === "qg_setting" || INVALIDATE_TABLES.has(e.table.name)) clear();
  };
  app.db.on("table:insert-after", onMutate, { signal });
  app.db.on("table:update-after", onChange, { signal });
  app.db.on("table:delete-after", onChange, { signal });
}

export const api: ApiTree = {
  stats: {
    get: {
      description: "Number of currently cached pages",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => ({ entries: storeOf(ctx.app).size }),
    },
  },
  purge: {
    post: {
      description: "Purge all cached HTML pages",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => {
        const map = storeOf(ctx.app);
        const purged = map.size;
        map.clear();
        return { purged };
      },
    },
  },
};

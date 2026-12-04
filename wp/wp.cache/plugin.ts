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
  "page", "page_text", "text", "text_lang", "page_url", "page_file", "page_redirect", "setting",
  "wp_term", "wp_term_node", "wp_comment", "wp_page_meta", "wp_field_group", "wp_field_value", "wp_product_review", "wp_page_password",
]);
const NO_CACHE_PATH = /(^|\/)(api|backend|dbFile|login|logout|register|account|system|cart|checkout)(\/|$)/i;
const HAS_POST_FORM = /<form\b[^>]*method\s*=\s*["']?post\b|cms\.cont\.login|name=["']?csrfToken\b/i;

function weakEtag(body: string): string {
  let h = 2166136261;
  for (let i = 0; i < body.length; i++) h = Math.imul(h ^ body.charCodeAt(i), 16777619);
  return `W/"${body.length.toString(36)}-${(h >>> 0).toString(36)}"`;
}

// Per-App cache state (multi-tenant safe).
const caches = new WeakMap<App, Map<string, { body: string; etag: string; expires: number }>>();
const storeOf = (app: App) => {
  let map = caches.get(app);
  if (!map) caches.set(app, map = new Map());
  return map;
};

/** Clear all cached pages for an app. */
export function purge(app: App): number {
  const map = storeOf(app);
  const count = map.size;
  map.clear();
  return count;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const clear = () => storeOf(app).clear();

  // Serve cached HTML early in route for anonymous GET without query params or unlocked password sessions.
  app.on("route", async ({ ctx }) => {
    if (ctx.req.method !== "GET" || ctx.user || ctx.req.url.search) return;
    if (ctx.sess?.data.wpPassword()) return;
    const path = ctx.req.appPath;
    if (NO_CACHE_PATH.test(path)) return;
    if (!await app.settings["wp.cache"].enabled) return;

    const key = `${ctx.lang}:${ctx.req.url.pathname}`;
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
    const remaining = Math.max(1, Math.floor((entry.expires - Date.now()) / 1000));
    const headers = {
      "Cache-Control": `public, max-age=${remaining}, s-maxage=${remaining}`,
      "ETag": entry.etag,
      "X-WP-Cache": "HIT",
    };
    if (ctx.req.headers.get("if-none-match") === entry.etag) {
      throw new Output("", { status: 304, headers });
    }
    throw new Output(entry.body, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8", ...headers },
    });
  }, { signal });

  // Store rendered HTML for anonymous 200 responses (never cache private/no-store or password-unlocked sessions).
  app.on("respond", async ({ ctx }) => {
    if (ctx.res.headers.get("X-WP-Cache") === "HIT") return;
    if (ctx.req.method !== "GET" || ctx.user || ctx.req.url.search) return;
    if (ctx.sess?.data.wpPassword()) return;
    const cc = ctx.res.headers.get("Cache-Control") ?? "";
    if (/no-store|private/i.test(cc)) return;
    if (ctx.res.status !== 200 || typeof ctx.res.body !== "string") return;
    const ct = ctx.res.headers.get("Content-Type") ?? "";
    if (!ct.includes("text/html")) return;
    const path = ctx.req.appPath;
    if (NO_CACHE_PATH.test(path) || HAS_POST_FORM.test(ctx.res.body)) return;

    const set = app.settings["wp.cache"];
    if (!await set.enabled) return;

    const ttl = Math.max(5, Number(await set.ttl) || 300);
    const max = Math.max(10, Number(await set.maxEntries) || 500);
    const map = storeOf(app);
    const key = `${ctx.lang}:${ctx.req.url.pathname}`;
    if (map.size >= max && !map.has(key)) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    const etag = weakEtag(ctx.res.body);
    map.set(key, { body: ctx.res.body, etag, expires: Date.now() + ttl * 1000 });
    ctx.res.headers.set("Cache-Control", `public, max-age=${ttl}, s-maxage=${ttl}`);
    ctx.res.headers.set("ETag", etag);
    ctx.res.headers.set("X-WP-Cache", "MISS");
  }, { signal });

  // Invalidate cache when CMS tables change.
  const onMutate = (e: { table: { name: string } }) => {
    if (INVALIDATE_TABLES.has(e.table.name)) clear();
  };
  app.db.on("table:insert-after", onMutate, { signal });
  app.db.on("table:update-after", onMutate, { signal });
  app.db.on("table:delete-after", onMutate, { signal });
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
      execute: (_args: unknown, ctx: Ctx) => ({ purged: purge(ctx.app) }),
    },
  },
};

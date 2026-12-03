import { Access, Output, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

export { dbSchema };

export const settingsSchema = {
  properties: {
    autoRedirectOnSlugChange: { type: "boolean", default: true, description: "Create a 301 entry in page_redirect whenever a page URL changes." },
    log404: { type: "boolean", default: true, description: "Log 404 responses with hit counter and referer." },
    max404Entries: { type: "integer", default: 1000, minimum: 50, maximum: 50000, description: "Maximum number of distinct 404 paths retained." },
  },
};

const ALLOWED_STATUS = new Set([301, 302, 307, 308, 410]);

/** Convert a simple wildcard pattern (`blog/*`) to a anchored RegExp. */
function compileRule(pattern: string, isRegex: boolean): RegExp | undefined {
  try {
    if (isRegex) return new RegExp(pattern);
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "(.*)");
    return new RegExp(`^${escaped}$`);
  } catch {
    return undefined;
  }
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // 1. Auto-301 redirect when a page's URL slug changes.
  app.db.on("table:update-before", async (e: { table: { name: string }; id: unknown; data?: Record<string, unknown> }) => {
    if (e.table.name !== "page_url" || typeof e.data?.url !== "string") return;
    if (!await app.settings["wp.redirects"].autoRedirectOnSlugChange) return;

    const newUrl = String(e.data.url).replace(/^\/+/, "");
    const key = (e.id && typeof e.id === "object" ? e.id : {}) as Record<string, unknown>;
    const pageId = Number(key.page_id ?? e.data.page_id);
    const lang = String(key.lang ?? e.data.lang ?? "");
    if (!Number.isSafeInteger(pageId) || pageId <= 0 || !lang) return;

    const prev = await app.db.row`SELECT url FROM page_url WHERE page_id = ${pageId} AND lang = ${lang}`;
    const oldUrl = String(prev?.url ?? "").replace(/^\/+/, "");
    if (!oldUrl || oldUrl === newUrl) return;

    const exists = await app.db.one`SELECT 1 FROM page_redirect WHERE request = ${oldUrl}`;
    if (!exists) {
      await app.db.exec`INSERT INTO page_redirect (request, redirect) VALUES (${oldUrl}, ${String(pageId)})`.catch(() => {});
    }
  }, { signal });

  // 2. Regex / Wildcard / 410 redirect rules evaluated on route.
  app.on("route", async ({ ctx }) => {
    const path = ctx.req.appPath;
    if (!path || path.startsWith("api/") || path.startsWith("backend")) return;

    const rules = await app.db.query<Row>`SELECT id, pattern, target, status, is_regex FROM wp_redirect_rule WHERE active = ${true}`;
    for (const rule of rules) {
      const re = compileRule(String(rule.pattern), Boolean(rule.is_regex));
      if (!re) continue;
      const match = path.match(re);
      if (!match) continue;

      const status = ALLOWED_STATUS.has(Number(rule.status)) ? Number(rule.status) : 301;
      app.db.exec`UPDATE wp_redirect_rule SET hits = hits + 1 WHERE id = ${Number(rule.id)}`.catch(() => {});

      if (status === 410) throw new Output("Gone", { status: 410 });
      let target = String(rule.target ?? "");
      for (let i = 1; i < match.length; i++) target = target.replaceAll(`$${i}`, match[i] ?? "");
      if (!target) continue;
      const location = /^https?:\/\//i.test(target) ? target : ctx.req.appUrl + target.replace(/^\/+/, "");
      ctx.res.status = status;
      ctx.res.headers.set("Location", location);
      throw new Output("", { status });
    }
  }, { signal });

  // 3. Non-blocking 404 hit log after response is ready.
  app.on("response-ready", ({ request, res }) => {
    if (res.status !== 404) return;
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/+/, "").slice(0, 255);
    if (!path || path.startsWith("api/") || path.startsWith("favicon.ico")) return;
    const referer = (request.headers.get("referer") ?? "").slice(0, 500);

    (async () => {
      if (!await app.settings["wp.redirects"].log404) return;
      const now = unixTime();
      const existing = await app.db.row`SELECT id FROM wp_404_log WHERE path = ${path}`;
      if (existing) {
        await app.db.exec`UPDATE wp_404_log SET hits = hits + 1, last_seen = ${now}, referer = ${referer || ""} WHERE id = ${Number(existing.id)}`;
      } else {
        await app.db.exec`INSERT INTO wp_404_log (path, referer, hits, first_seen, last_seen) VALUES (${path}, ${referer}, ${1}, ${now}, ${now})`;
      }
    })().catch(() => {});
  }, { signal });
}

export const api: ApiTree = {
  rules: {
    get: {
      description: "List regex/wildcard redirect rules",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => ctx.app.db.query`SELECT * FROM wp_redirect_rule ORDER BY id DESC`,
    },
    post: {
      description: "Create a redirect rule",
      access: Access.SUPERUSER,
      input: s.object({
        pattern: s.string(),
        target: s.optional(s.string()),
        status: s.optional(s.number()),
        is_regex: s.optional(s.boolean()),
      }),
      execute: async ({ pattern, target, status, is_regex }: { pattern: string; target?: string; status?: number; is_regex?: boolean }, ctx: Ctx) => {
        const code = ALLOWED_STATUS.has(Number(status)) ? Number(status) : 301;
        const id = await ctx.app.db.table("wp_redirect_rule").insert({
          pattern: pattern.trim().replace(/^\/+/, ""),
          target: (target ?? "").trim(),
          status: code,
          is_regex: Boolean(is_regex),
          active: true,
          hits: 0,
          created: unixTime(),
        });
        return { id };
      },
    },
    ":id": {
      paramSchema: s.number(),
      delete: {
        description: "Delete a redirect rule",
        access: Access.SUPERUSER,
        execute: async ({ id }: { id: number }, ctx: Ctx) => {
          await ctx.app.db.exec`DELETE FROM wp_redirect_rule WHERE id = ${id}`;
          return { ok: true };
        },
      },
    },
  },
  log404: {
    get: {
      description: "List logged 404 paths ordered by hits",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => ctx.app.db.query`SELECT * FROM wp_404_log ORDER BY hits DESC, last_seen DESC LIMIT 200`,
    },
    delete: {
      description: "Clear 404 log",
      access: Access.SUPERUSER,
      execute: async (_args: unknown, ctx: Ctx) => {
        await ctx.app.db.exec`DELETE FROM wp_404_log`;
        return { ok: true };
      },
    },
    promote: {
      post: {
        description: "Turn a 404 entry into a 301 direct link in page_redirect",
        access: Access.SUPERUSER,
        input: s.object({ id: s.number(), redirect: s.string() }),
        execute: async ({ id, redirect }: { id: number; redirect: string }, ctx: Ctx) => {
          const row = await ctx.app.db.row`SELECT path FROM wp_404_log WHERE id = ${id}`;
          if (!row) return { ok: false };
          await ctx.app.db.exec`INSERT INTO page_redirect (request, redirect) VALUES (${String(row.path)}, ${redirect.trim()})`;
          await ctx.app.db.exec`DELETE FROM wp_404_log WHERE id = ${id}`;
          return { ok: true };
        },
      },
    },
  },
};

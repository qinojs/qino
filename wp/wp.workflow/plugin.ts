import { randomBytes } from "node:crypto";
import { Access, requestStorage, s, unixTime } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";

import { isBackendPath, upsertPageMeta } from "./mod.ts";
import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

export const settingsSchema = {
  properties: {
    enforceAuthorOwnership: { type: "boolean", default: false, description: "Restrict level-2 edit access on pages with an author to the author (level-3 admins/superusers bypass)." },
    lockTtlSeconds: { type: "integer", default: 120, minimum: 30, maximum: 1800, description: "Concurrent edit lock duration in seconds." },
  },
};

const VALID_STATUS = new Set(["draft", "pending_review", "approved"]);
const pendingPagesCache = new WeakMap<App, Set<number>>();

async function getPendingPageIds(app: App): Promise<Set<number>> {
  let set = pendingPagesCache.get(app);
  if (set) return set;
  const rows = await app.db.query<{ page_id: number }>`SELECT page_id FROM wp_page_meta WHERE status = ${"pending_review"}`;
  set = new Set(rows.map((r) => Number(r.page_id)));
  pendingPagesCache.set(app, set);
  return set;
}

/** Create a signed shareable preview token for an unpublished page. */
export async function createPreviewToken(app: App, pageId: number, { ttlHours = 72, usrId = 0 } = {}): Promise<{ token: string; expires_at: number }> {
  const token = randomBytes(24).toString("hex");
  const now = unixTime();
  const expires_at = now + Math.max(1, ttlHours) * 3600;
  await app.db.table("wp_preview_token").insert({ page_id: pageId, token, expires_at, created_by: usrId, created_at: now });
  return { token, expires_at };
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Record page author automatically when a page is created.
  app.db.on("table:insert-after", async (e: { table: { name: string }; id: unknown; data?: Record<string, unknown> }) => {
    if (e.table.name !== "page" || e.data?.type === "c") return;
    const pageId = Number(e.id);
    if (!Number.isSafeInteger(pageId) || pageId <= 0) return;
    const ctx = requestStorage.getStore();
    const authorId = ctx?.user?.id ?? 0;
    const status = Number(e.data?.access) === 1 ? "approved" : "draft";
    await app.db.exec`INSERT INTO wp_page_meta (page_id, author_id, status, sticky, updated_at) VALUES (${pageId}, ${authorId}, ${status}, ${false}, ${unixTime()})`.catch(() => {});
  }, { signal });

  // Keep pending-review page ID cache fresh whenever wp_page_meta changes.
  const clearPending = (e: { table: { name: string } }) => {
    if (e.table.name === "wp_page_meta") pendingPagesCache.delete(app);
  };
  app.db.on("table:insert-after", clearPending, { signal });
  app.db.on("table:update-after", clearPending, { signal });
  app.db.on("table:delete-after", clearPending, { signal });

  // Grant read access via valid ?wp_preview=<token> and enforce optional author ownership.
  cms(app).on("node:access", async (e) => {
    const ctx = requestStorage.getStore();
    if (!ctx) return;

    // 1. Shareable preview link grant for private drafts.
    const token = ctx.req.query.wp_preview;
    if (token && e.access < 1) {
      const pageId = e.node.vs.type === "c" ? Number(e.node.vs.page_id ?? e.node.id) : e.node.id;
      const hit = await app.db.row`SELECT id FROM wp_preview_token WHERE token = ${token} AND page_id = ${pageId} AND expires_at > ${unixTime()}`;
      if (hit) e.access = 1;
    }

    // 2. Pending review pages remain hidden from public visitors even if page.access was toggled (cached per App).
    if (e.access === 1 && !e.user) {
      const pageId = e.node.vs.type === "c" ? Number(e.node.vs.page_id ?? e.node.id) : e.node.id;
      const pending = await getPendingPageIds(app);
      if (pending.has(pageId)) e.access = 0;
    }

    // 3. Optional author ownership ("own posts only" for level-2 editors).
    if (e.access === 2 && e.user && !e.user.superuser && await app.settings["wp.workflow"].enforceAuthorOwnership) {
      const pageId = e.node.vs.type === "c" ? Number(e.node.vs.page_id ?? e.node.id) : e.node.id;
      const meta = await app.db.row`SELECT author_id FROM wp_page_meta WHERE page_id = ${pageId}`;
      if (meta && Number(meta.author_id) > 0 && Number(meta.author_id) !== e.user.id) {
        e.access = 1;
      }
    }
  }, { signal });

  // Inject post-lock heartbeat script when editing a frontend page in edit mode (skip backend).
  app.on("html-ready", ({ ctx }) => {
    const c = cmsCtx(ctx);
    if (isBackendPath(ctx.req.appPath) || !c.editmode || !ctx.user || !c.mainNode.exists()) return;
    ctx.res.html.jsData.wpLock = {
      pageId: c.mainNode.id,
      endpoint: `${ctx.req.appUrl}api/wp.workflow/lock`,
    };
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.workflow/pub/lock.js");
  }, { signal });
}

export const api: ApiTree = {
  preview: {
    post: {
      description: "Create a shareable preview token for a page",
      access: Access.USER,
      input: s.object({ pageId: s.number(), ttlHours: s.optional(s.number()) }),
      execute: async ({ pageId, ttlHours }: { pageId: number; ttlHours?: number }, ctx: Ctx) => {
        const node = await cms(ctx.app).node(pageId);
        if (await node.access() < 2) return { ok: false, error: "Forbidden" };
        const res = await createPreviewToken(ctx.app, pageId, { ttlHours: ttlHours ?? 72, usrId: ctx.user?.id ?? 0 });
        const url = await node.url();
        return { ok: true, ...res, url: `${url}${url.includes("?") ? "&" : "?"}wp_preview=${res.token}` };
      },
    },
    ":token": {
      paramSchema: s.string(),
      delete: {
        description: "Revoke a preview token",
        access: Access.USER,
        execute: async ({ token }: { token: string }, ctx: Ctx) => {
          const row = await ctx.app.db.row`SELECT page_id, created_by FROM wp_preview_token WHERE token = ${token}`;
          if (!row) return { ok: true };
          const node = await cms(ctx.app).node(Number(row.page_id));
          if (Number(row.created_by) !== ctx.user?.id && await node.access() < 2) return { ok: false, error: "Forbidden" };
          await ctx.app.db.exec`DELETE FROM wp_preview_token WHERE token = ${token}`;
          return { ok: true };
        },
      },
    },
  },
  meta: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "Get editorial metadata (author, status, sticky) for a page",
        access: Access.USER,
        execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => {
          const row = await ctx.app.db.row`SELECT * FROM wp_page_meta WHERE page_id = ${pageId}`;
          return row ?? { page_id: pageId, author_id: 0, status: "draft", sticky: false };
        },
      },
      put: {
        description: "Update editorial status, author, or sticky flag",
        access: Access.USER,
        input: s.object({
          status: s.optional(s.string()),
          author_id: s.optional(s.number()),
          sticky: s.optional(s.boolean()),
        }),
        execute: async ({ pageId, status: nextStatus, author_id, sticky: nextSticky }: { pageId: number; status?: string; author_id?: number; sticky?: boolean }, ctx: Ctx) => {
          const node = await cms(ctx.app).node(pageId);
          if (await node.access() < 2) return { ok: false, error: "Forbidden" };
          const vals = await upsertPageMeta(ctx.app, pageId, {
            status: nextStatus && VALID_STATUS.has(nextStatus) ? nextStatus : undefined,
            authorId: author_id,
            sticky: nextSticky,
          });
          return { ok: true, page_id: pageId, ...vals };
        },
      },
    },
  },
  lock: {
    post: {
      description: "Acquire or refresh an edit lock on a page",
      access: Access.USER,
      input: s.object({ pageId: s.number(), takeover: s.optional(s.boolean()) }),
      execute: async ({ pageId, takeover }: { pageId: number; takeover?: boolean }, ctx: Ctx) => {
        const usrId = ctx.user?.id ?? 0;
        const now = unixTime();
        const ttl = Number(await ctx.app.settings["wp.workflow"].lockTtlSeconds) || 120;
        const current = await ctx.app.db.row`SELECT usr_id, expires_at FROM wp_edit_lock WHERE page_id = ${pageId}`;
        if (current && Number(current.expires_at) > now && Number(current.usr_id) !== usrId && !takeover) {
          const holder = await ctx.app.db.row`SELECT username FROM usr WHERE id = ${Number(current.usr_id)}`;
          return { locked: true, by: Number(current.usr_id), username: String(holder?.username ?? `#${current.usr_id}`), expires_at: Number(current.expires_at) };
        }
        if (current) {
          await ctx.app.db.exec`UPDATE wp_edit_lock SET usr_id = ${usrId}, locked_at = ${now}, expires_at = ${now + ttl} WHERE page_id = ${pageId}`;
        } else {
          await ctx.app.db.exec`INSERT INTO wp_edit_lock (page_id, usr_id, locked_at, expires_at) VALUES (${pageId}, ${usrId}, ${now}, ${now + ttl})`;
        }
        return { locked: false, by: usrId, expires_at: now + ttl };
      },
    },
    delete: {
      description: "Release an edit lock held by the current user",
      access: Access.USER,
      input: s.object({ pageId: s.number() }),
      execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => {
        await ctx.app.db.exec`DELETE FROM wp_edit_lock WHERE page_id = ${pageId} AND usr_id = ${ctx.user?.id ?? 0}`;
        return { ok: true };
      },
    },
  },
};

import { Access, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

export const settingsSchema = {
  properties: {
    requireModeration: { type: "boolean", default: true, description: "Hold new guest comments as pending until approved." },
    autoApproveLoggedIn: { type: "boolean", default: true, description: "Automatically approve comments posted by logged-in users." },
  },
};

const VALID_STATUS = new Set(["approved", "pending", "spam", "trash"]);

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", async (e: { table: { name: string }; id: unknown }) => {
    if (e.table.name !== "page") return;
    const pageId = Number(e.id);
    if (Number.isSafeInteger(pageId) && pageId > 0) {
      await app.db.exec`DELETE FROM wp_comment WHERE page_id = ${pageId}`.catch(() => {});
    }
  }, { signal });
}

export const api: ApiTree = {
  list: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "List approved comments for a page",
        access: Access.PUBLIC,
        execute: ({ pageId }: { pageId: number }, ctx: Ctx) =>
          ctx.app.db.query`SELECT id, page_id, parent_id, usr_id, author_name, body, created
            FROM wp_comment WHERE page_id = ${pageId} AND status = ${"approved"} ORDER BY created ASC, id ASC`,
      },
      post: {
        description: "Post a comment or threaded reply on a page",
        access: Access.PUBLIC,
        input: s.object({
          author_name: s.string(),
          author_email: s.optional(s.string()),
          body: s.string(),
          parent_id: s.optional(s.number()),
        }),
        execute: async ({ pageId, author_name, author_email, body, parent_id }: { pageId: number; author_name: string; author_email?: string; body: string; parent_id?: number }, ctx: Ctx) => {
          const set = ctx.app.settings["wp.comments"];
          const autoApprove = (ctx.user && await set.autoApproveLoggedIn) || !await set.requireModeration;
          const status = autoApprove ? "approved" : "pending";
          const id = await ctx.app.db.table("wp_comment").insert({
            page_id: pageId,
            parent_id: Math.max(0, Number(parent_id) || 0),
            usr_id: ctx.user?.id ?? 0,
            author_name: author_name.trim().slice(0, 120),
            author_email: (author_email ?? "").trim().slice(0, 200),
            body: body.trim().slice(0, 4000),
            status,
            created: unixTime(),
          });
          return { id, status };
        },
      },
    },
  },
  moderate: {
    ":id": {
      paramSchema: s.number(),
      put: {
        description: "Change a comment's moderation status (approved, pending, spam, trash)",
        access: Access.SUPERUSER,
        input: s.object({ status: s.string() }),
        execute: async ({ id, status }: { id: number; status: string }, ctx: Ctx) => {
          if (!VALID_STATUS.has(status)) return { ok: false, error: "Invalid status" };
          await ctx.app.db.exec`UPDATE wp_comment SET status = ${status} WHERE id = ${id}`;
          return { ok: true, id, status };
        },
      },
      delete: {
        description: "Permanently delete a comment",
        access: Access.SUPERUSER,
        execute: async ({ id }: { id: number }, ctx: Ctx) => {
          await ctx.app.db.exec`DELETE FROM wp_comment WHERE id = ${id}`;
          return { ok: true };
        },
      },
    },
  },
};

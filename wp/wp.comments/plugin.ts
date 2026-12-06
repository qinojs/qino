import { Access, s } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import dbSchema from "./dbschema.json" with { type: "json" };
import { STATUSES, submitComment } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export { dbSchema };

export const settingsSchema = {
  properties: {
    requireModeration: { type: "boolean", default: true, description: "Hold new guest comments as pending until approved." },
    autoApproveLoggedIn: { type: "boolean", default: true, description: "Automatically approve comments posted by logged-in users." },
    maxLinks: { type: "integer", default: 2, minimum: 0, maximum: 50, description: "Auto-flag guest comments with more than this many links as spam (0 disables)." },
    notifyOnComment: { type: "boolean", default: false, description: "Send a background email to identity.contact.email when a new non-spam comment is submitted." },
  },
};

const readable = async ({ pageId }: Record<string, unknown>, ctx: Ctx) => (await cms(ctx.app).node(Number(pageId))).isReadable();

export const api: ApiTree = {
  list: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "List approved comments for a page",
        access: Access.PUBLIC,
        guard: readable,
        execute: ({ pageId }: { pageId: number }, ctx: Ctx) =>
          ctx.app.db.query`SELECT id, page_id, parent_id, usr_id, author_name, body, created
            FROM wp_comment WHERE page_id = ${pageId} AND status = ${"approved"} ORDER BY created ASC, id ASC`,
      },
      post: {
        description: "Post a comment or threaded reply on a page",
        access: Access.PUBLIC,
        guard: readable,
        input: s.object({
          author_name: s.string(),
          author_email: s.optional(s.string()),
          body: s.string(),
          parent_id: s.optional(s.number()),
        }),
        execute: ({ pageId, author_name, author_email, body, parent_id }: { pageId: number; author_name: string; author_email?: string; body: string; parent_id?: number }, ctx: Ctx) =>
          submitComment(ctx.app, ctx, { pageId, authorName: author_name, authorEmail: author_email, body, parentId: parent_id }),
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
          if (!STATUSES.has(status)) return { ok: false, error: "Invalid status" };
          await ctx.app.db.table("wp_comment").update(id, { status });
          return { ok: true, id, status };
        },
      },
      delete: {
        description: "Permanently delete a comment",
        access: Access.SUPERUSER,
        execute: async ({ id }: { id: number }, ctx: Ctx) => {
          await ctx.app.db.table("wp_comment").delete(id);
          return { ok: true };
        },
      },
    },
  },
};

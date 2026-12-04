import { Access, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

export const settingsSchema = {
  properties: {
    requireModeration: { type: "boolean", default: true, description: "Hold new guest comments as pending until approved." },
    autoApproveLoggedIn: { type: "boolean", default: true, description: "Automatically approve comments posted by logged-in users." },
    maxLinks: { type: "integer", default: 2, minimum: 0, maximum: 50, description: "Auto-flag guest comments with more than this many links as spam (0 disables)." },
    notifyOnComment: { type: "boolean", default: false, description: "Send a background email to identity.contact.email when a new non-spam comment is submitted." },
  },
};

const VALID_STATUS = new Set(["approved", "pending", "spam", "trash"]);

/** Validate, spam-check, and insert a comment (shared by REST API and frontend block). */
export async function submitComment(
  app: App,
  ctx: { user?: { id: number } | null },
  input: { pageId: number; authorName: string; authorEmail?: string; body: string; parentId?: number },
): Promise<{ id: number; status: string }> {
  const cleanName = input.authorName.trim().slice(0, 120);
  const cleanBody = input.body.trim().slice(0, 4000);
  if (!cleanName || !cleanBody) throw new Error("Author name and comment body are required.");

  const set = app.settings["wp.comments"];
  const maxLinks = Number(await set.maxLinks) || 0;
  const linkCount = (cleanBody.match(/https?:\/\/|www\./gi) ?? []).length;
  const isSpam = !ctx.user && maxLinks > 0 && linkCount > maxLinks;
  const autoApprove = (ctx.user && await set.autoApproveLoggedIn) || !await set.requireModeration;
  const status = isSpam ? "spam" : autoApprove ? "approved" : "pending";
  const id = Number(await app.db.table("wp_comment").insert({
    page_id: input.pageId,
    parent_id: Math.max(0, Number(input.parentId) || 0),
    usr_id: ctx.user?.id ?? 0,
    author_name: cleanName,
    author_email: (input.authorEmail ?? "").trim().slice(0, 200),
    body: cleanBody,
    status,
    created: unixTime(),
  }));

  if (status !== "spam" && await set.notifyOnComment) {
    (async () => {
      const to = String(await app.settings.identity?.contact?.email ?? "").trim();
      if (!to) return;
      const mailer = await import("@qino/qino/messaging.email").catch(() => null);
      if (!mailer?.send) return;
      await mailer.send(app, { email: [to] }, {
        title: `New comment (${status}) by ${cleanName}`,
        format: "md",
        text: `Page #${input.pageId}\n\n${cleanBody}`,
      });
    })().catch(() => {});
  }
  return { id, status };
}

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

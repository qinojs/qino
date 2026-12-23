import { ApiError, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

export const STATUSES = new Set(["approved", "pending", "spam", "trash"]);

/** Validate, spam-check, and insert a comment (shared by REST API and frontend block). */
export async function submitComment(
  app: App,
  ctx: { user?: { id: number } | null },
  input: { pageId: number; authorName: string; authorEmail?: string; body: string; parentId?: number },
): Promise<{ id: number; status: string }> {
  const cleanName = input.authorName.trim().slice(0, 120);
  const cleanBody = input.body.trim().slice(0, 4000);
  if (!cleanName || !cleanBody) throw new ApiError(422, "Author name and comment body are required.");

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

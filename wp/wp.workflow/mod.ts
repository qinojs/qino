import { randomBytes } from "node:crypto";
import { html, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** Insert or update editorial metadata (author, status, sticky) for a page. */
export async function upsertPageMeta(
  app: App,
  pageId: number,
  patch: { status?: string; sticky?: boolean; authorId?: number },
): Promise<{ author_id: number; status: string; sticky: boolean }> {
  const { db } = app;
  const row = await db.row`SELECT author_id, status, sticky FROM wp_page_meta WHERE page_id = ${pageId}`;
  const vals = {
    author_id: patch.authorId ?? Number(row?.author_id ?? 0),
    status: patch.status ?? String(row?.status ?? "approved"),
    sticky: patch.sticky ?? Boolean(row?.sticky),
    updated_at: unixTime(),
  };
  await db.table("wp_page_meta").ensure({ page_id: pageId, ...vals });
  return vals;
}

/** Create a signed shareable preview token for an unpublished page. */
export async function createPreviewToken(app: App, pageId: number, { ttlHours = 72, usrId = 0 } = {}): Promise<{ token: string; expires_at: number }> {
  const token = randomBytes(24).toString("hex");
  const now = unixTime();
  const expires_at = now + Math.max(1, ttlHours) * 3600;
  await app.db.table("wp_preview_token").insert({ page_id: pageId, token, expires_at, created_by: usrId, created_at: now });
  return { token, expires_at };
}

/** Collect all site pages below root (skipping `backend` and `system` subtrees). */
export async function sitePages(app: App, limit = 150): Promise<Node[]> {
  const root = await cms(app).node(1);
  const pages: Node[] = [];
  const walk = async (node: Node) => {
    for (const child of (await node.children({ type: "p" })).values()) {
      if (child.vs.name === "backend" || child.vs.name === "system") continue;
      pages.push(child);
      if (pages.length < limit) await walk(child);
    }
  };
  await walk(root);
  return pages;
}

/** Shared backend pagination bar for WP admin tables. */
export function renderPager(
  curPage: number,
  totalPages: number,
  totalItems: number,
  link: (page: number) => string,
  pageLabel: Promise<string> | string,
): Promise<HtmlString> | "" {
  if (totalPages <= 1) return "";
  return html.async`<div class=wp-toolbar style="padding:.65rem 1rem;margin:0">
    <small>${pageLabel} ${curPage} / ${totalPages} (${totalItems})</small>
    <div style="display:flex;gap:.5rem">
      ${curPage > 1 ? html`<a href="${link(curPage - 1)}">← Previous</a>` : ""}
      ${curPage < totalPages ? html`<a href="${link(curPage + 1)}">Next →</a>` : ""}
    </div>
  </div>`;
}

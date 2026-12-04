import { html, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** True when a request path targets the Qino backend (with or without language prefix). */
export const isBackendPath = (appPath: string): boolean => /(^|\/)backend(\/|$)/.test(appPath);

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
  await (row
    ? db.table("wp_page_meta").update({ page_id: pageId }, vals)
    : db.table("wp_page_meta").insert({ page_id: pageId, ...vals }));
  return vals;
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
  baseQuery: string,
  pageLabel: Promise<string> | string,
): Promise<HtmlString> | "" {
  if (totalPages <= 1) return "";
  return html.async`<div class=wp-toolbar style="padding:.65rem 1rem;margin:0">
    <small>${pageLabel} ${curPage} / ${totalPages} (${totalItems})</small>
    <div style="display:flex;gap:.5rem">
      ${curPage > 1 ? html`<a href="${baseQuery}&p=${curPage - 1}">← Previous</a>` : ""}
      ${curPage < totalPages ? html`<a href="${baseQuery}&p=${curPage + 1}">Next →</a>` : ""}
    </div>
  </div>`;
}

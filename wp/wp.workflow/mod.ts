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
    sticky: patch.sticky ?? !!row?.sticky,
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
      if (pages.length >= limit) return;
      if (child.vs.name === "backend" || child.vs.name === "system") continue;
      pages.push(child);
      if (pages.length < limit) await walk(child);
    }
  };
  await walk(root);
  return pages;
}

/** Public-safe display name for a user (prefers real name; never exposes a login email). */
export function publicAuthorName(
  u: { given_name?: unknown; family_name?: unknown; username?: unknown } | null | undefined,
  fallback = "Author",
): string {
  const full = [u?.given_name, u?.family_name].map((v) => String(v ?? "").trim()).filter(Boolean).join(" ");
  if (full) return full;
  const raw = String(u?.username ?? "").trim();
  const at = raw.indexOf("@");
  return (at < 0 ? raw : raw.slice(0, at)) || fallback;
}

type T = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<string>;

/** Shared filter tabs of the WP admin tables: `[key, label, count]` each. */
export const renderTabs = (active: string, link: (key: string) => string, tabs: [string, unknown, number][]): Promise<HtmlString> =>
  html.async`<nav class=wp-tabs>${tabs.map(([key, label, n]) =>
    html.async`<a href="${link(key)}" class="${active === key ? "-active" : ""}">${label} <small>(${n})</small></a>`)}</nav>`;

/** Shared dialog of the WP admin tables; `button` stands next to Cancel. */
export const renderDialog = (id: string, title: unknown, body: unknown, button: unknown, t: T): Promise<HtmlString> =>
  html.async`<dialog id="${id}" closedby=any aria-labelledby="${id}-t" style="width:min(36rem, 92vw)">
    <header>
      <strong id="${id}-t">${title}</strong>
      <button type=button class=u2-unstyle command=close commandfor="${id}" aria-label="${t`Close`}">×</button>
    </header>
    ${body}
    <footer style="justify-content:flex-end">
      <button type=button class=u2-unstyle command=close commandfor="${id}">${t`Cancel`}</button>
      ${button}
    </footer>
  </dialog>`;

/** Pagination metadata and bar for a known total count (for SQL LIMIT/OFFSET queries). */
export function pagerFor(total: number, page: unknown, perPage = 25) {
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const curPage = Math.min(Math.max(1, Number(page) | 0), totalPages);
  const offset = (curPage - 1) * perPage;
  const pager = (link: (page: number) => string, t: T): Promise<HtmlString> | "" => totalPages <= 1 ? "" : html.async`<div class="wp-toolbar wp-pager">
    <small>${t`Page`} ${curPage} / ${totalPages} (${total})</small>
    <div class=u2-flex style="--u2-Gap:.4rem; align-items:center">
      ${curPage > 1 ? html.async`<a href="${link(curPage - 1)}">← ${t`Previous`}</a>` : ""}
      ${curPage < totalPages ? html.async`<a href="${link(curPage + 1)}">${t`Next`} →</a>` : ""}
    </div>
  </div>`;
  return { curPage, totalPages, offset, perPage, pager };
}

/** The rows of one page of a WP admin table, and the pagination bar for it. */
export function paginate<Item>(items: Item[], page: unknown, perPage = 25) {
  const { offset, pager } = pagerFor(items.length, page, perPage);
  return { visible: items.slice(offset, offset + perPage), pager };
}

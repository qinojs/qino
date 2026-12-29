import { cms } from "@qino/qino/cms";
import { requestStorage, sql, unixTime } from "@qino/qino";

import type { App, Row } from "@qino/qino";

/** Turn an arbitrary label into a URL-safe slug. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .normalize("NFC")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "") || "term";
}

/** Create or return an existing term for (taxonomy, slug). */
export async function ensureTerm(
  app: App,
  taxonomy: string,
  name: string,
  { slug, description = "", parentId = 0 }: { slug?: string; description?: string; parentId?: number } = {},
): Promise<number> {
  const tax = slugify(taxonomy);
  const key = slugify(slug || name);
  const existing = await app.db.one`SELECT id FROM wp_term WHERE taxonomy = ${tax} AND slug = ${key}`;
  if (existing) return Number(existing);
  return Number(await app.db.table("wp_term").insert({
    taxonomy: tax,
    slug: key,
    name: name.trim() || key,
    description,
    parent_id: parentId,
    sort: 0,
  }));
}

/** Assign a term to a page (idempotent). */
export async function assignTerm(app: App, pageId: number, termId: number): Promise<void> {
  await app.db.table("wp_term_node").ensure({ term_id: termId, page_id: pageId });
}

/** Remove a term from a page. */
export async function unassignTerm(app: App, pageId: number, termId: number): Promise<void> {
  await app.db.table("wp_term_node").delete({ term_id: termId, page_id: pageId });
}

/** List terms attached to a page (optionally filtered by taxonomy). */
export function termsOfPage(app: App, pageId: number, taxonomy?: string): Promise<Row[]> {
  return app.db.query`SELECT t.* FROM wp_term t JOIN wp_term_node tn ON tn.term_id = t.id
    WHERE tn.page_id = ${pageId} ${taxonomy ? sql`AND t.taxonomy = ${slugify(taxonomy)}` : sql``} ORDER BY t.taxonomy, t.sort, t.name`;
}

/** Find related page IDs ordered by number of shared terms. */
export async function relatedPageIds(app: App, pageId: number, limit = 5): Promise<number[]> {
  return (await app.db.col`SELECT tn2.page_id, COUNT(*) AS shared
    FROM wp_term_node tn1
    JOIN wp_term_node tn2 ON tn2.term_id = tn1.term_id AND tn2.page_id != ${pageId}
    WHERE tn1.page_id = ${pageId}
    GROUP BY tn2.page_id
    ORDER BY shared DESC, tn2.page_id DESC
    LIMIT ${limit}`).map(Number);
}

/** Only count assignments that the current visitor can read, pre-filtering in SQL and batch-loading page rows. */
export async function visibleTerms(app: App, taxonomy?: string) {
  const ctx = requestStorage.getStore();
  const guest = !ctx?.user && !ctx?.req.query.wp_preview;
  const now = unixTime() + 99;
  const tax = taxonomy ? slugify(taxonomy) : "";
  const pageCond = guest ? sql`AND (p.access IS NULL OR p.access > 0)
    AND (p.online_start IS NULL OR p.online_start = 0 OR p.online_start < ${now})
    AND (p.online_end IS NULL OR p.online_end = 0 OR p.online_end > ${now})` : sql``;
  const rows = await app.db.query`SELECT t.*, tn.page_id FROM wp_term t
    JOIN wp_term_node tn ON tn.term_id = t.id
    JOIN page p ON p.id = tn.page_id
    WHERE 1 = 1 ${tax ? sql`AND t.taxonomy = ${tax}` : sql``} ${pageCond}
    ORDER BY t.taxonomy, t.sort, t.name`;
  if (!rows.length) return [];
  const pageRows = await app.db.query`SELECT p.* FROM page p
    WHERE p.id IN (SELECT tn.page_id FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id ${tax ? sql`WHERE t.taxonomy = ${tax}` : sql``})
    ${pageCond}`;
  const cm = cms(app);
  const readable = new Set<number>();
  await Promise.all(pageRows.map(async (p) => {
    const node = await cm.node(Number(p.id), p as Record<string, string | number>);
    if (node.exists() && await node.isReadable()) readable.add(node.id);
  }));
  const counts = new Map<number, Row & { name: string; slug: string; count: number }>();
  for (const { page_id, ...term } of rows) {
    if (!readable.has(Number(page_id))) continue;
    counts.getOrInsertComputed(Number(term.id), () => ({ ...term, name: String(term.name), slug: String(term.slug), count: 0 })).count++;
  }
  return [...counts.values()];
}

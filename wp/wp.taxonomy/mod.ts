import type { App, Row } from "@qino/qino";

/** Turn an arbitrary label into a URL-safe slug. */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "term";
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
  const existing = await app.db.row`SELECT id FROM wp_term WHERE taxonomy = ${tax} AND slug = ${key}`;
  if (existing) return Number(existing.id);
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
  const exists = await app.db.one`SELECT 1 FROM wp_term_node WHERE term_id = ${termId} AND page_id = ${pageId}`;
  if (!exists) await app.db.exec`INSERT INTO wp_term_node (term_id, page_id) VALUES (${termId}, ${pageId})`;
}

/** Remove a term from a page. */
export async function unassignTerm(app: App, pageId: number, termId: number): Promise<void> {
  await app.db.exec`DELETE FROM wp_term_node WHERE term_id = ${termId} AND page_id = ${pageId}`;
}

/** List terms attached to a page (optionally filtered by taxonomy). */
export function termsOfPage(app: App, pageId: number, taxonomy?: string): Promise<Row[]> {
  if (taxonomy) {
    return app.db.query<Row>`SELECT t.* FROM wp_term t JOIN wp_term_node tn ON tn.term_id = t.id
      WHERE tn.page_id = ${pageId} AND t.taxonomy = ${taxonomy} ORDER BY t.sort, t.name`;
  }
  return app.db.query<Row>`SELECT t.* FROM wp_term t JOIN wp_term_node tn ON tn.term_id = t.id
    WHERE tn.page_id = ${pageId} ORDER BY t.taxonomy, t.sort, t.name`;
}

/** Find related page IDs ordered by number of shared terms. */
export async function relatedPageIds(app: App, pageId: number, limit = 5): Promise<number[]> {
  const rows = await app.db.query<Row>`SELECT tn2.page_id, COUNT(*) AS shared
    FROM wp_term_node tn1
    JOIN wp_term_node tn2 ON tn2.term_id = tn1.term_id AND tn2.page_id != ${pageId}
    WHERE tn1.page_id = ${pageId}
    GROUP BY tn2.page_id
    ORDER BY shared DESC, tn2.page_id DESC
    LIMIT ${limit}`;
  return rows.map((r) => Number(r.page_id));
}

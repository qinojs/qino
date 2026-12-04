import { sql, sqlSearch, unixTime } from "@qino/qino";

import type { App, Row } from "@qino/qino";

/** Files with their metadata and use count, best match then newest first. `type` is a mime prefix;
 *  `unused` keeps files no page uses, `empty` also lists files without content. */
export function listFiles(
  app: App,
  { type, folder, q, unused, empty, limit = 60 }: { type?: string; folder?: string; q?: string; unused?: boolean; empty?: boolean; limit?: number } = {},
): Promise<Row[]> {
  const search = sqlSearch(q ?? "", ["f.name", "m.alt", "m.title", "m.caption", "m.copyright"]);
  const mime = type?.trim().toLowerCase().replace(/[!%_]/g, "!$&");
  return app.db.query<Row>`SELECT f.id, f.name, f.mime, f.size, f.access,
      m.alt, m.caption, m.title, m.description, m.copyright, m.folder,
      (SELECT COUNT(*) FROM page_file pf WHERE pf.file_id = f.id) AS uses
    FROM file f LEFT JOIN wp_file_meta m ON m.file_id = f.id
    WHERE ${search.where}
      ${empty ? sql`` : sql`AND f.size > 0 AND f.name != ${""}`}
      ${unused ? sql`AND NOT EXISTS (SELECT 1 FROM page_file pf WHERE pf.file_id = f.id)` : sql``}
      ${mime ? sql`AND LOWER(f.mime) LIKE ${mime + "%"} ESCAPE '!'` : sql``}
      ${folder?.trim() ? sql`AND LOWER(m.folder) = ${folder.trim().toLowerCase()}` : sql``}
    ORDER BY ${search.order}, f.id DESC LIMIT ${Math.min(200, Math.max(1, limit))}`;
}

/** Insert or update global metadata for a dbFile; fields left out stay. */
export async function upsertFileMeta(
  app: App,
  fileId: number,
  patch: { alt?: string; caption?: string; title?: string; description?: string; copyright?: string; folder?: string },
): Promise<Record<string, string>> {
  const vals = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v!.trim()]));
  await app.db.table("wp_file_meta").ensure({ ...vals, file_id: fileId, updated: unixTime() });
  return vals;
}

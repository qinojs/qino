import { sql, sqlSearch, unixTime } from "@qino/qino";

import type { App, Row, Sql } from "@qino/qino";

/** Counts what uses the file `f`: the rows linking to it, without its metadata and old versions. */
export const fileUses = (app: App): Sql => sql.join(app.db.table("file").children
  .filter(({ table }) => table.name !== "wp_file_meta" && !table.name.startsWith("_vers_"))
  .map(({ table, name }) => sql`(SELECT COUNT(*) FROM ${sql.id(table)} u WHERE u.${sql.id(name)} = f.id)`), " + ");

/** Files with their metadata and use count, best match then newest first. `type` is a mime prefix;
 *  `unused` keeps files nothing uses, `empty` also lists files without content. */
export function listFiles(
  app: App,
  { type, folder, q, unused, empty, limit = 60, offset = 0 }: { type?: string; folder?: string; q?: string; unused?: boolean; empty?: boolean; limit?: number; offset?: number } = {},
): Promise<Row[]> {
  const search = sqlSearch(q ?? "", ["f.name", "m.alt", "m.title", "m.caption", "m.copyright"]);
  const mime = type?.trim().toLowerCase().replace(/[!%_]/g, "!$&");
  const uses = fileUses(app);
  return app.db.query`SELECT f.id, f.name, f.mime, f.size, f.access,
      m.alt, m.caption, m.title, m.description, m.copyright, m.folder,
      ${uses} AS uses
    FROM file f LEFT JOIN wp_file_meta m ON m.file_id = f.id
    WHERE ${search.where}
      ${empty ? sql`` : sql`AND f.size > 0 AND f.name != ${""}`}
      ${unused ? sql`AND ${uses} = 0` : sql``}
      ${mime ? sql`AND LOWER(f.mime) LIKE ${mime + "%"} ESCAPE '!'` : sql``}
      ${folder?.trim() ? sql`AND LOWER(m.folder) = ${folder.trim().toLowerCase()}` : sql``}
    ORDER BY ${search.order}, f.id DESC LIMIT ${Math.min(200, Math.max(1, limit))} OFFSET ${Math.max(0, offset | 0)}`;
}

/** Count files matching the same filters as `listFiles()` (for pagination). */
export async function countFiles(
  app: App,
  { type, folder, q, unused, empty }: { type?: string; folder?: string; q?: string; unused?: boolean; empty?: boolean } = {},
): Promise<number> {
  const search = sqlSearch(q ?? "", ["f.name", "m.alt", "m.title", "m.caption", "m.copyright"]);
  const mime = type?.trim().toLowerCase().replace(/[!%_]/g, "!$&");
  const uses = fileUses(app);
  return Number(await app.db.one`SELECT COUNT(*)
    FROM file f LEFT JOIN wp_file_meta m ON m.file_id = f.id
    WHERE ${search.where}
      ${empty ? sql`` : sql`AND f.size > 0 AND f.name != ${""}`}
      ${unused ? sql`AND ${uses} = 0` : sql``}
      ${mime ? sql`AND LOWER(f.mime) LIKE ${mime + "%"} ESCAPE '!'` : sql``}
      ${folder?.trim() ? sql`AND LOWER(m.folder) = ${folder.trim().toLowerCase()}` : sql``}`);
}

/** Insert or update global metadata for a dbFile; fields left out stay. */
export async function upsertFileMeta(
  app: App,
  fileId: number,
  patch: { alt?: string; caption?: string; title?: string; description?: string; copyright?: string; folder?: string },
): Promise<Record<string, string>> {
  const vals = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined).map(([k, v]) => [k, v.trim()]));
  await app.db.table("wp_file_meta").ensure({ ...vals, file_id: fileId, updated: unixTime() });
  return vals;
}

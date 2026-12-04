import { Access, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

export { dbSchema };

/** Insert or update global metadata for a dbFile (shared by API and Media Library backend). */
export async function upsertFileMeta(
  app: App,
  fileId: number,
  patch: { alt?: string; caption?: string; title?: string; description?: string; copyright?: string; folder?: string },
) {
  const { db } = app;
  const cur = await db.row`SELECT * FROM wp_file_meta WHERE file_id = ${fileId}`;
  const vals = {
    alt: (patch.alt ?? String(cur?.alt ?? "")).trim(),
    caption: (patch.caption ?? String(cur?.caption ?? "")).trim(),
    title: (patch.title ?? String(cur?.title ?? "")).trim(),
    description: (patch.description ?? String(cur?.description ?? "")).trim(),
    copyright: (patch.copyright ?? String(cur?.copyright ?? "")).trim(),
    folder: (patch.folder ?? String(cur?.folder ?? "")).trim(),
    updated: unixTime(),
  };
  await (cur
    ? db.table("wp_file_meta").update({ file_id: fileId }, vals)
    : db.table("wp_file_meta").insert({ file_id: fileId, ...vals }));
  return vals;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", (e: { table: { name: string }; id: unknown }) => {
    const fileId = Number(e.id);
    if (e.table.name === "file" && Number.isSafeInteger(fileId) && fileId > 0) {
      app.db.exec`DELETE FROM wp_file_meta WHERE file_id = ${fileId}`.catch(() => {});
    }
  }, { signal });
}

export const api: ApiTree = {
  files: {
    get: {
      description: "Search and filter media files by type, folder, and query",
      access: Access.USER,
      input: s.object({
        type: s.optional(s.string()),
        folder: s.optional(s.string()),
        q: s.optional(s.string()),
        limit: s.optional(s.number()),
      }),
      execute: async (input: { type?: string; folder?: string; q?: string; limit?: number }, ctx: Ctx) => {
        const limit = Math.min(200, Math.max(1, Number(input.limit) || 60));
        const rows = await ctx.app.db.query<Row>`SELECT f.id, f.name, f.mime, f.size, f.access,
            m.alt, m.caption, m.title, m.description, m.copyright, m.folder,
            (SELECT COUNT(*) FROM page_file pf WHERE pf.file_id = f.id) AS uses
          FROM file f LEFT JOIN wp_file_meta m ON m.file_id = f.id
          ORDER BY f.id DESC LIMIT ${limit * 3}`;

        const q = (input.q ?? "").trim().toLowerCase();
        const type = (input.type ?? "").trim().toLowerCase();
        const folder = (input.folder ?? "").trim().toLowerCase();

        return rows.filter((r) => {
          if (type && !String(r.mime ?? "").toLowerCase().startsWith(type)) return false;
          if (folder && String(r.folder ?? "").toLowerCase() !== folder) return false;
          if (q) {
            const hay = `${r.name ?? ""} ${r.alt ?? ""} ${r.title ?? ""} ${r.caption ?? ""} ${r.copyright ?? ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }).slice(0, limit);
      },
    },
    ":fileId": {
      paramSchema: s.number(),
      put: {
        description: "Update global metadata (alt, caption, title, description, copyright, folder) for a file",
        access: Access.USER,
        input: s.object({
          alt: s.optional(s.string()),
          caption: s.optional(s.string()),
          title: s.optional(s.string()),
          description: s.optional(s.string()),
          copyright: s.optional(s.string()),
          folder: s.optional(s.string()),
        }),
        execute: async ({ fileId, ...patch }: { fileId: number; alt?: string; caption?: string; title?: string; description?: string; copyright?: string; folder?: string }, ctx: Ctx) => ({
          ok: true,
          file_id: fileId,
          ...await upsertFileMeta(ctx.app, fileId, patch),
        }),
      },
    },
  },
};

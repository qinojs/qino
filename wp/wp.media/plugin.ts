import { Access, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

export { dbSchema };

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", async (e: { table: { name: string }; id: unknown }) => {
    if (e.table.name !== "file") return;
    const fileId = Number(e.id);
    if (Number.isSafeInteger(fileId) && fileId > 0) {
      await app.db.exec`DELETE FROM wp_file_meta WHERE file_id = ${fileId}`.catch(() => {});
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
        execute: async ({ fileId, alt, caption, title, description, copyright, folder }: { fileId: number; alt?: string; caption?: string; title?: string; description?: string; copyright?: string; folder?: string }, ctx: Ctx) => {
          const cur = await ctx.app.db.row`SELECT * FROM wp_file_meta WHERE file_id = ${fileId}`;
          const vals = {
            alt: alt ?? String(cur?.alt ?? ""),
            caption: caption ?? String(cur?.caption ?? ""),
            title: title ?? String(cur?.title ?? ""),
            description: description ?? String(cur?.description ?? ""),
            copyright: copyright ?? String(cur?.copyright ?? ""),
            folder: folder ?? String(cur?.folder ?? ""),
            updated: unixTime(),
          };
          if (cur) {
            await ctx.app.db.exec`UPDATE wp_file_meta SET alt = ${vals.alt}, caption = ${vals.caption}, title = ${vals.title},
              description = ${vals.description}, copyright = ${vals.copyright}, folder = ${vals.folder}, updated = ${vals.updated}
              WHERE file_id = ${fileId}`;
          } else {
            await ctx.app.db.exec`INSERT INTO wp_file_meta (file_id, alt, caption, title, description, copyright, folder, updated)
              VALUES (${fileId}, ${vals.alt}, ${vals.caption}, ${vals.title}, ${vals.description}, ${vals.copyright}, ${vals.folder}, ${vals.updated})`;
          }
          return { ok: true, file_id: fileId, ...vals };
        },
      },
    },
  },
};

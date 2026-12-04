import { Access, s } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };
import { listFiles, upsertFileMeta } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export { dbSchema };

export const api: ApiTree = {
  files: {
    get: {
      description: "Search and filter media files by type, folder, and query",
      access: Access.SUPERUSER,
      input: s.object({
        type: s.optional(s.string()),
        folder: s.optional(s.string()),
        q: s.optional(s.string()),
        limit: s.optional(s.number()),
      }),
      execute: (filter: { type?: string; folder?: string; q?: string; limit?: number }, ctx: Ctx) => listFiles(ctx.app, { ...filter, empty: true }),
    },
    ":fileId": {
      paramSchema: s.number(),
      put: {
        description: "Update global metadata (alt, caption, title, description, copyright, folder) for a file",
        access: Access.SUPERUSER,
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

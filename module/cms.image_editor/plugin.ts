// deno-lint-ignore-file no-explicit-any
import { Access, isTrustedOrigin, Output, s } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";

import { getHistory, getMeta, isWritable, restore, setMeta, writablePage } from "./lib/service.ts";

import type { App, ApiTree, Ctx } from "@qino/qino";

// hpos/vpos focus point of an image, in percent (0–100). Versioned via the `file` table.
export const dbSchema = {
  properties: {
    file: {
      additionalProperties: {
        properties: {
          hpos: { type: "number" },
          vpos: { type: "number" },
        },
      },
    },
  },
};

const canWrite = ({ file }: any, ctx: Ctx) => isWritable(ctx, file);

export const api: ApiTree = {
  meta: {
    ":file": {
      paramSchema: s.number(),
      get: {
        description: "Read editable image meta (name, hpos, vpos).",
        access: Access.USER,
        guard: canWrite,
        execute: ({ file }: any, ctx: any) => getMeta(ctx, file),
      },
      put: {
        description: "Update image meta (name, hpos, vpos).",
        access: Access.USER,
        guard: canWrite,
        input: s.object({
          name: s.optional(s.string()),
          hpos: s.optional(s.number()),
          vpos: s.optional(s.number()),
        }),
        execute: ({ file, name, hpos, vpos }: any, ctx: any) => setMeta(ctx, file, { name, hpos, vpos }),
      },
    },
  },
  history: {
    ":file": {
      paramSchema: s.number(),
      get: {
        description: "Version history of an image as an HTML table.",
        access: Access.USER,
        guard: canWrite,
        execute: ({ file }: any, ctx: any) => getHistory(ctx, file),
      },
    },
  },
  restore: {
    ":file": {
      paramSchema: s.number(),
      post: {
        description: "Restore a previous version of an image.",
        access: Access.USER,
        guard: canWrite,
        input: s.object({ log: s.number() }),
        execute: ({ file, log }: any, ctx: any) => restore(ctx, file, Number(log)),
      },
    },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }) {
  cms(app).on("page:render-after", ({ ctx }) => {
    if (!cmsCtx(ctx).editmode || ctx.req.query.cms_noFrontend) return;
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "cms.image_editor/pub/init.mjs");
  }, { signal });

  // Replace an existing image with the edited version (keeps the filename).
  app.on("route", ({ ctx }) => {
    if (ctx.req.method !== "POST" || !ctx.req.url.search) return;
    return (async () => {
      const upload = await ctx.req.files.editedImage;
      if (!upload) return;

      const fileId = Number(ctx.req.query.file_id ?? 0);
      const page = isTrustedOrigin(ctx.req) && await writablePage(ctx, fileId);
      if (!page) { ctx.res.status = 403; throw new Output({ error: "not allowed" }); }

      const dbFile = await app.dbFiles.file(fileId);
      upload.name = dbFile.name || upload.name; // preserve file name — some rows have none
      await dbFile.replaceFromUpload(upload);

      throw new Output({ id: String(dbFile), url: await dbFile.url() });
    })();
  }, { signal });
}

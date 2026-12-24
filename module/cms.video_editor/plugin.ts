// deno-lint-ignore-file no-explicit-any
import { Access, isTrustedOrigin, Output, s } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";

import { getHistory, getPageMedia, getProject, isWritable, restore, setProject, writablePage } from "./lib/service.ts";
import { editorView } from "./view/editor.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { ApiTree, App, Ctx } from "@qino/qino";

const { name } = manifest;

// Non-destructive timeline project JSON stored on the (versioned) `file` table.
export const dbSchema = {
  properties: {
    file: {
      additionalProperties: {
        properties: {
          video_project: { type: "string" },
        },
      },
    },
  },
};

const canWrite = ({ file }: any, ctx: Ctx) => isWritable(ctx, file);

export const api: ApiTree = {
  project: {
    ":file": {
      paramSchema: s.number(),
      get: {
        description: "Read editable video info and saved timeline project JSON.",
        access: Access.USER,
        guard: canWrite,
        execute: ({ file }: any, ctx: Ctx) => getProject(ctx, file),
      },
      put: {
        description: "Save timeline project JSON and optional video name.",
        access: Access.USER,
        guard: canWrite,
        input: s.object({
          name: s.optional(s.string()),
          project: s.optional(s.any()),
        }),
        execute: ({ file, name: fileName, project }: any, ctx: Ctx) =>
          setProject(ctx, file, { name: fileName, project }),
      },
    },
  },
  media: {
    ":file": {
      paramSchema: s.number(),
      get: {
        description: "List media files attached to the video's CMS page.",
        access: Access.USER,
        guard: canWrite,
        execute: ({ file }: any, ctx: Ctx) => getPageMedia(ctx, file),
      },
    },
  },
  history: {
    ":file": {
      paramSchema: s.number(),
      get: {
        description: "Version history of a video file.",
        access: Access.USER,
        guard: canWrite,
        execute: ({ file }: any, ctx: Ctx) => getHistory(ctx, file),
      },
    },
  },
  restore: {
    ":file": {
      paramSchema: s.number(),
      post: {
        description: "Restore a previous version of a video file.",
        access: Access.USER,
        guard: canWrite,
        input: s.object({ log: s.number() }),
        execute: ({ file, log }: any, ctx: Ctx) => restore(ctx, file, Number(log)),
      },
    },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }) {
  cms(app).on("page:render-after", ({ ctx }) => {
    if (!cmsCtx(ctx).editmode || ctx.req.query.cms_noFrontend) return;
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "cms.video_editor/pub/init.mjs");
  }, { signal });

  app.on("route", ({ ctx }) => {
    // Standalone editor route: /cms.video_editor?file=<id>
    if (ctx.req.method === "GET" && ctx.req.appPath === name) {
      const fileId = Number(ctx.req.query.file ?? 0);
      if (!fileId) throw new Output("missing file id", { status: 400 });
      return (async () => {
        if (!await isWritable(ctx, fileId)) throw new Output("not allowed", { status: 403 });
        const dbFile = await app.dbFiles.file(fileId);
        if (!await dbFile.exists()) throw new Output("file not found", { status: 404 });
        ctx.res.html.content = editorView(fileId, dbFile.vs?.name ?? "");
        throw new Output();
      })();
    }

    // Replace an existing video with the rendered export (keeps the filename).
    if (ctx.req.method === "POST" && ctx.req.appPath === name && ctx.req.url.search) {
      return (async () => {
        const upload = await ctx.req.files.editedVideo;
        if (!upload) return;

        const fileId = Number(ctx.req.query.file_id ?? 0);
        const page = isTrustedOrigin(ctx.req) && await writablePage(ctx, fileId);
        if (!page) { ctx.res.status = 403; throw new Output({ error: "not allowed" }); }

        const dbFile = await app.dbFiles.file(fileId);
        upload.name = dbFile.name || upload.name; // preserve file name
        await dbFile.replaceFromUpload(upload);

        throw new Output({ id: String(dbFile), url: await dbFile.url() });
      })();
    }
  }, { signal });
}

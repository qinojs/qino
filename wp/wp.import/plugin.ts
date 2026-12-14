import { Access, s } from "@qino/qino";

import { exportAcfWxr } from "./acf.ts";
import { exportPagesJson, importWxr } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export const api: ApiTree = {
  wxr: {
    get: {
      description: "Export pages with ACF values as WordPress WXR drafts",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => exportAcfWxr(ctx.app, ctx.lang),
    },
    post: {
      description: "Import a WordPress WXR XML export into CMS pages and taxonomies",
      access: Access.SUPERUSER,
      input: s.object({
        xml: s.string(),
        parentPageId: s.optional(s.number()),
        lang: s.optional(s.string()),
        downloadMedia: s.optional(s.boolean()),
        userMapping: s.optional(s.record(s.string())),
      }),
      execute: ({ xml, ...options }: { xml: string; parentPageId?: number; lang?: string; downloadMedia?: boolean; userMapping?: Record<string, string> }, ctx: Ctx) =>
        importWxr(ctx.app, xml, options),
    },
  },
  export: {
    get: {
      description: "Export CMS pages as JSON",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => exportPagesJson(ctx.app, ctx.lang),
    },
  },
};

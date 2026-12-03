import { Access, s } from "@qino/qino";

import { exportPagesJson, importWxr } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export const api: ApiTree = {
  wxr: {
    post: {
      description: "Import a WordPress WXR XML export into CMS pages and taxonomies",
      access: Access.SUPERUSER,
      input: s.object({
        xml: s.string(),
        parentPageId: s.optional(s.number()),
        lang: s.optional(s.string()),
      }),
      execute: ({ xml, parentPageId, lang }: { xml: string; parentPageId?: number; lang?: string }, ctx: Ctx) =>
        importWxr(ctx.app, xml, { parentPageId: parentPageId ?? 1, lang }),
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

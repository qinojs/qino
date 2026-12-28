import { Access, s } from "@qino/qino";
import { cmsCtx } from "@qino/qino/cms";

import { exportAcfWxr } from "./acf.ts";
import { exportPagesJson, importWxr } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

/** Functional responsive layout rules for imported WordPress Gutenberg blocks. */
const WP_BLOCK_CSS = `.wp-block-columns{display:flex;flex-wrap:wrap;gap:1.5rem}
.wp-block-column{flex:1 1 16rem;min-width:0}
.wp-block-cover{position:relative;display:grid;place-items:center;overflow:hidden;padding:2rem;color:#fff}
.wp-block-cover__image-background{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0}
.wp-block-cover__background{position:absolute;inset:0;background:rgb(0 0 0 / .45);z-index:1}
.wp-block-cover__inner-container{position:relative;z-index:2;width:100%}
.wp-block-buttons{display:flex;flex-wrap:wrap;gap:.75rem}
.wp-block-button__link{display:inline-block;padding:.6em 1.2em;border:1px solid currentColor;border-radius:var(--radius,.25rem);text-decoration:none}
.wp-block-gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(14rem,1fr));gap:1rem;margin:1rem 0}
.wp-block-gallery>figure{margin:0}
.wp-block-gallery img{width:100%;height:auto;display:block}
.wp-block-table{overflow-x:auto}
.has-text-align-center{text-align:center}`;

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("html-ready", ({ ctx }) => {
    const { mainNode } = cmsCtx(ctx);
    if (!mainNode || mainNode.vs.module === "cms.layout.backend") return;
    if (ctx.res.html.content.includes("wp-block-")) ctx.res.html.inlineStyles.add(WP_BLOCK_CSS);
  }, { signal });
}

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
        productCategoryBase: s.optional(s.string()),
        userMapping: s.optional(s.record(s.string())),
      }),
      execute: ({ xml, ...options }: { xml: string; parentPageId?: number; lang?: string; downloadMedia?: boolean; productCategoryBase?: string; userMapping?: Record<string, string> }, ctx: Ctx) =>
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

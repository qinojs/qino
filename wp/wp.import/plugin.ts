import { Access, s } from "@qino/qino";
import { cmsCtx } from "@qino/qino/cms";

import { exportAcfWxr } from "./acf.ts";
import { stripShortcodes } from "./html.ts";
import { exportPagesJson, importWxr } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

/** Functional responsive layout rules for imported WordPress Gutenberg blocks. */
const WP_BLOCK_CSS = `.wp-block-columns{display:flex;flex-wrap:wrap;gap:1.5rem;margin-block:clamp(1.5rem,4vw,3rem)}
.wp-block-column{flex:1 1 0;min-width:0;container-type:inline-size;line-height:1.5;--line-height:1.5;hyphens:auto;-webkit-hyphens:auto;hyphenate-limit-chars:6 3 3;overflow-wrap:break-word}
.wp-block-column>:first-child{margin-top:0}
.wp-block-column>:last-child{margin-bottom:0}
:is(.wp-block-column,.wp-block-cover) :is(h1,h2,h3,h4,h5,h6){line-height:1.25;--line-height:1.25}
@container (max-width:22rem){.wp-block-column :is(h1,h2){font-size:clamp(1.25rem,8cqi,1.65rem)}}
@media (width >= 48rem){.wp-block-columns{flex-wrap:nowrap}.wp-block-column[style*="flex-basis"]{flex-grow:0}}
@media (width < 48rem){.wp-block-columns{display:grid;grid-template-columns:minmax(0,1fr);gap:1.25rem}}
.wp-block-cover{min-height:27rem;position:relative;display:grid;place-items:center;overflow:hidden;padding:clamp(1.25rem,4vw,2.5rem);margin-block:1.5rem;color:#fff}
.wp-block-cover :is(h1,h2,h3,h4,h5,h6){color:inherit}
.wp-block-cover a:not(.wp-block-button__link){color:inherit}
.wp-block-cover__image-background{position:absolute;inset:0;width:100%;height:100%;block-size:100%;object-fit:cover;z-index:0}
.wp-block-cover__background{position:absolute;inset:0;background:#000;opacity:.5;z-index:1}
.wp-block-cover__inner-container{position:relative;z-index:2;width:100%}
.wp-block-buttons{display:flex;flex-wrap:wrap;gap:.75rem;margin-block:1rem}
.wp-block-button__link{display:inline-block;padding:.6em 1.2em;border:1px solid var(--color,currentColor);border-radius:var(--radius,.25rem);background:var(--color,currentColor);color:var(--color-bg,#fff);text-decoration:none;font-weight:500}
.wp-block-button__link:visited{color:var(--color-bg,#fff)}
.wp-block-button__link:is(:hover,:focus){background:var(--color-6,var(--color,currentColor));border-color:var(--color-6,var(--color,currentColor));color:var(--color-bg,#fff)}
.wp-block-button.is-style-outline>.wp-block-button__link{background:transparent;color:inherit;border-color:currentColor}
.wp-block-button.is-style-outline>.wp-block-button__link:is(:hover,:focus){background:color-mix(in srgb,currentColor 14%,transparent);color:inherit;border-color:currentColor}
.is-content-justification-center{justify-content:center}
.is-content-justification-right{justify-content:flex-end}
.is-content-justification-space-between{justify-content:space-between}
.wp-block-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(14rem,100%),1fr));gap:1rem;margin:1.5rem 0}
.wp-block-gallery.columns-1{grid-template-columns:1fr}
.wp-block-gallery.columns-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.wp-block-gallery.columns-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.wp-block-gallery.columns-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.wp-block-gallery.columns-5{grid-template-columns:repeat(5,minmax(0,1fr))}
.wp-block-gallery.columns-6{grid-template-columns:repeat(6,minmax(0,1fr))}
@media (width <= 48rem){.wp-block-gallery:not(.columns-1){grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem}}
@media (width < 20rem){.wp-block-gallery:not(.columns-1){grid-template-columns:1fr}}
.wp-block-gallery>figure{margin:0;display:flex;flex-direction:column}
.wp-block-gallery img{width:100%;height:auto;display:block}
.wp-block-gallery.is-cropped img{aspect-ratio:3/2;object-fit:cover}
.wp-block-gallery .size-thumbnail img{max-inline-size:9.375rem;aspect-ratio:1;object-fit:cover;margin-inline:auto}
img.wp-block-image-box{inline-size:30%}
img.wp-block-avatar{inline-size:4rem;aspect-ratio:1;object-fit:cover;vertical-align:middle}
.wp-block-image,.wp-block-column figure{margin:1rem 0}
:is(.wp-block-gallery,.wp-block-image,.wp-block-column figure) figcaption{text-align:center;font-size:.875em;line-height:1.35;margin-top:.35rem;opacity:.85}
.wp-block-table{margin:1rem 0;overflow-x:auto}
.wp-block-table table{width:100%;border-collapse:collapse}
.wp-block-table :is(td,th){border:1px solid color-mix(in srgb,currentColor 50%,transparent);vertical-align:top}
@media (width <= 36rem){.wp-block-table :is(td,th){font-size:.875rem;padding-inline:.25em;hyphens:auto}}
.wp-block-table thead th{border-bottom:2px solid;text-align:center}
.wp-block-group{margin-block:1rem}
.has-text-align-center{text-align:center}
.has-text-align-right{text-align:right}
.has-text-align-left{text-align:left}
img:is(.alignleft,.alignright,.aligncenter),.wp-block-image img,.wp-block-column img{max-width:100%;height:auto}
.alignleft{float:left;margin:0 1.25rem 1rem 0}
.alignright{float:right;margin:0 0 1rem 1.25rem}
.aligncenter{display:block;margin:1rem auto}
@media (width <= 36rem){.alignleft,.alignright{float:none;display:block;margin:1rem auto}}`;

const WP_SHORTCODE_EDIT_CSS = `[contenteditable] .wp-shortcode{display:inline-block;padding:.15em .45em;border:1px dashed currentColor;border-radius:.25em;font-family:monospace;font-size:.875em;opacity:.85}`;

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("html-ready", async ({ ctx }) => {
    const { mainNode, editmode } = cmsCtx(ctx);
    if (!mainNode || mainNode.vs.module === "cms.layout.backend") return;
    if (ctx.res.status < 400) {
      const page = await mainNode.page();
      const robots = String(page.settings.wp_robots() || "");
      if (robots && (!page.vs.searchable ? robots.startsWith("noindex") : robots.startsWith("index,"))) {
        ctx.res.html.meta.robots = robots;
      }
    }
    let html = ctx.res.html.content;
    if (html.includes("wp-shortcode")) {
      if (editmode) ctx.res.html.inlineStyles.add(WP_SHORTCODE_EDIT_CSS);
      else ctx.res.html.content = html = stripShortcodes(html);
    }
    if (html.includes("wp-block-") || html.includes("alignleft") || html.includes("alignright") || html.includes("aligncenter") || html.includes("has-text-align-")) {
      ctx.res.html.inlineStyles.add(WP_BLOCK_CSS);
    }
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
        confirmProductLocks: s.optional(s.string()),
        userMapping: s.optional(s.record(s.string())),
      }),
      execute: ({ xml, ...options }: { xml: string; parentPageId?: number; lang?: string; downloadMedia?: boolean; productCategoryBase?: string; confirmProductLocks?: string; userMapping?: Record<string, string> }, ctx: Ctx) =>
        importWxr(ctx.app, xml, { ...options, confirmProductLocks: options.confirmProductLocks ?? "" }),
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

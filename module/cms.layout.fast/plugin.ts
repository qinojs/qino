import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

// Inline critical CSS: zero external requests, zero :has()/backdrop-filter/hyphens, system fonts.
const CSS =
  "*,::before,::after{box-sizing:border-box}" +
  "html{font:100%/1.55 system-ui,-apple-system,sans-serif;color:var(--c-fg,#1a1a1a);background:var(--c-bg,#fff)}" +
  "body{margin:0}" +
  "img,svg,video{max-width:100%;height:auto}" +
  "a{color:var(--c-acc,#0550ae)}" +
  "#container{min-height:100dvh;display:flex;flex-direction:column}" +
  "#container>.-skip{position:absolute;inset-block-start:0;inset-inline-start:0;translate:0 -150%;padding:.75rem 1rem;background:var(--c-bg,#fff);color:var(--c-fg,#1a1a1a)}" +
  "#container>.-skip:focus{translate:0}" +
  ".-w{width:min(100% - 2rem,64rem);margin-inline:auto}" +
  "#head{border-block-end:1px solid #0002;padding-block:.75rem}" +
  "#head>.-w{display:flex;align-items:center;gap:1rem;flex-wrap:wrap}" +
  "#head .-brand{margin-inline-end:auto;font-weight:700;text-decoration:none;color:inherit}" +
  "#head .-open,#head .-close{display:none;font:inherit;background:none;border:1px solid #0003;border-radius:.25rem;padding:.25rem .6rem;cursor:pointer}" +
  "#head-nav{all:unset;display:block}" +
  "#head-nav ul{margin:0;padding:0;list-style:none}" +
  "#head-nav nav>ul{display:flex;flex-wrap:wrap;gap:1rem}" +
  "#head-nav a{color:inherit;text-decoration:none;padding-block:.25rem;display:inline-block}" +
  "#head-nav .cmsActive>a{font-weight:700;text-decoration:underline}" +
  "#head-nav li>ul{display:none}" +
  "#content{flex:1;padding-block:1.5rem}" +
  "#foot{border-block-start:1px solid #0002;padding-block:1rem;font-size:.9rem;opacity:.8;content-visibility:auto;contain-intrinsic-size:auto 6rem}" +
  "@media(width>=48rem) and (hover:hover){" +
    "#head-nav nav>ul>li{position:relative}" +
    "#head-nav nav>ul>li>ul{position:absolute;inset-block-start:100%;inset-inline-start:0;z-index:1;min-width:11rem;padding:.4rem .75rem;background:var(--c-bg,#fff);border:1px solid #0002}" +
    "#head-nav nav>ul>li:hover>ul,#head-nav nav>ul>li:focus-within>ul{display:block}" +
  "}" +
  "@media(width<48rem),(hover:none){@supports selector(:popover-open){" +
    "#head .-open{display:revert}" +
    "#head-nav:not(:popover-open){display:none}" +
    "#head-nav:popover-open{position:fixed;inset:auto 0 0;max-height:80dvh;overflow:auto;padding:1rem;background:var(--c-bg,#fff);border-block-start:1px solid #0003}" +
    "#head-nav:popover-open>.-close{display:block;margin-inline-start:auto;margin-block-end:.5rem}" +
    "#head-nav:popover-open nav>ul{flex-direction:column;gap:.5rem}" +
    "#head-nav:popover-open a{display:block}" +
  "}}";

const cleanColor = (v: unknown) => String(v ?? "").replace(/[^\w#(),.%\s-]/g, "").trim();

/** Zero-JS, inline-CSS layout: renders layout page, nav, main and footer in parallel. */
async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const app = node.app;
  const brand = app.settings.identity;
  const layoutPromise = node.cms.layoutPage(node.module!.name);

  // Fetch brand settings, layout page and main content concurrently.
  const [layout, name, accent, bg, main] = await Promise.all([
    layoutPromise,
    Promise.resolve(brand?.name).catch(() => ""),
    Promise.resolve(brand?.brand?.primaryColor).catch(() => ""),
    Promise.resolve(brand?.brand?.backgroundColor).catch(() => ""),
    node.cont("main").then((c) => c.html()),
  ]);

  const [nav, foot] = await Promise.all([
    layout.cont("nav", "cms.cont.nav").then((c) => c.html()),
    layout.cont("foot").then((c) => c.html()),
  ]);

  const vars = [
    cleanColor(accent) && `--c-acc:${cleanColor(accent)}`,
    cleanColor(bg) && `--c-bg:${cleanColor(bg)}`,
  ].filter(Boolean);
  ctx.res.html.inlineStyles.add(vars.length ? `:root{${vars.join(";")}}${CSS}` : CSS);

  const label = String(name ?? "").trim() || "Home";
  return html`<div id=container>
  <a class=-skip href=#content>Skip to content</a>
  <header id=head>
    <div class=-w>
      <a class=-brand href="${ctx.req.appUrl}">${label}</a>
      <button type=button class=-open popovertarget=head-nav>Menu</button>
      <div id=head-nav popover>
        <button type=button class=-close popovertarget=head-nav popovertargetaction=hide>Close</button>
        ${nav}
      </div>
    </div>
  </header>
  <main id=content tabindex=-1><div class=-w>${main}</div></main>
  <footer id=foot><div class=-w>${foot}</div></footer>
</div>`;
}

export const cms = {
  node: {
    render,
  },
};

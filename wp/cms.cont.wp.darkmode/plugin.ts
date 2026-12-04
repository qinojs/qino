import { html } from "@qino/qino";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const IS_BACKEND = /(^|\/)backend(\/|$)/;
const AUTO_SVG = html.raw(`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/></svg>`);
const BOOT_SCRIPT = `<script>(function(){try{var m=localStorage.getItem("wp_color_scheme");if(m==="dark"||m==="light"||m==="light dark"){document.documentElement.style.colorScheme=m;document.documentElement.dataset.theme=m==="light dark"?"auto":m;}}catch(e){}})();</script>\n`;

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Apply saved dark/light theme across every public page (not only pages with the toggle block).
  app.on("html-ready", ({ ctx }) => {
    if (IS_BACKEND.test(ctx.req.appPath)) return;
    ctx.res.html.head += BOOT_SCRIPT;
    ctx.res.html.styles.add(ctx.req.moduleUrl + "cms.cont.wp.darkmode/pub/main.css");
  }, { signal });
}

function render(node: Node) {
  return html.async`<div class="wp-darkmode-wrap u2-width"><button type=button class=wp-darkmode aria-label="${node.app.t.in("cms.cont.wp.darkmode")`Toggle color scheme`}">${AUTO_SVG}<span class=-label>Auto</span></button></div>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

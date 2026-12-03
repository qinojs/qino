import { html } from "@qino/qino";

import type { Node } from "@qino/qino/cms";

const AUTO_SVG = html.raw(`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3v18a9 9 0 0 0 0-18Z" fill="currentColor"/></svg>`);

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

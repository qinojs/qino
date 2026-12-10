/* The shadow root for all CMS UI: panel, inline overlays, dialogs. Page markup stays in the
  * document (styled by inline/page.css). Dialogs: root.alert(), root.confirm(), root.modal().
  *
  * u2 runs scoped here with its own registry and version, independent of the page's u2. */
import { scope } from '@qino/u2/js/dialog/dialog.js';
import { attachShadow } from '@qino/u2/u2/enhance.js';

import { ctx } from '@qino/pub/qino.js';

/* ─── styles: module css adopted into the root ─────────────────────────────── */

/** A module stylesheet as constructed sheet; href is relative to the module dir. Such a sheet resolves
 *  url() against the document, so it is rebased onto the css file. */
const sheet = (href) => {
  const url = href.startsWith('@') ? import.meta.resolve(href) : new URL(ctx.moduleUrl + href, location.href).href;
  return fetch(url).then((r) => r.text()).then((css) => new CSSStyleSheet().replace(
    css.replace(/url\((["']?)(?!data:|https?:|\/)([^"')]+)\1\)/g, (_, _q, path) => `url("${new URL(path, url)}")`)));
};

// The CMS look of every <qino-cms>: the u2 classless layer as in the backend (norm.css and base.css
// come with enhance()), the CMS chrome, and the site's chosen CMS UI on top.
const base = Promise.all(['@qino/u2/css/classless/variables.css', '@qino/u2/css/classless/classless.css',
  '@qino/u2/css/classless/more.css', 'cms/pub/css/ui.css', 'cms.frontend/pub/css/off.css',
  globalThis.qino?.cms?.uiModule?.concat('/pub/ui.css')].filter(Boolean).map(sheet));

customElements.define('qino-cms', class extends HTMLElement {
  connectedCallback() {
this.hidden = false; // render it hidden, so it does not show unstyled
    if (this.shadowRoot) return;
    // enhance() from here on loads and registers u2 elements in the markup below
    const shadow = attachShadow(this, { mode: 'open' });
    shadow.append(...this.childNodes); // markup inside, e.g. a notice in the page
    base.then((sheets) => {
      shadow.adoptedStyleSheets = [...sheets, ...shadow.adoptedStyleSheets];
      this.hidden = false; // render it hidden, so it does not show unstyled
    });
  }
  /** Anything mounting into the CMS root adds its stylesheet through here. */
  addStyle(href) { return addStyle(href); }
});

export const root = document.body.appendChild(document.createElement('qino-cms')).shadowRoot;

// Page-level handlers (content marking, context menu) must not see clicks inside a dialog.
const isolate = (el) => ['click', 'mousedown', 'touchstart'].forEach((type) =>
  el.addEventListener(type, (e) => e.stopPropagation()));

const scoped = scope({ root, init: isolate });

// t`` returns a thenable -> await it, else u2 takes the promise as options object.
Object.assign(root, scoped, {
  alert:   async (text)          => scoped.alert(await text),
  confirm: async (text)          => scoped.confirm(await text),
  prompt:  async (text, initial) => scoped.prompt(await text, initial),
});

// serialised after the base, so the cascade follows call order; the fetch starts at once, only the push waits
let pending = base;

/** Adopt a module stylesheet into the root; href is relative to the module dir. */
function addStyle(href) {
  const loading = sheet(href);
  return pending = pending.then(async () => root.adoptedStyleSheets.push(await loading));
}

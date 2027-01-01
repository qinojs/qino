/* The shadow root for all CMS UI: panel, inline overlays, dialogs. Page markup stays in the
  * document (styled by inline/page.css). Dialogs: root.alert(), root.confirm(), root.modal().
  *
  * u2 runs scoped here with its own registry and version, independent of the page's u2. */
import { scope } from '@qino/u2/js/dialog/dialog.js';
import { sheet as u2Sheet } from '@qino/u2/u2/Element.js';
import { attachShadow } from '@qino/u2/u2/enhance.js';

import { ctx } from '@qino/pub/qino.js';
import { defineInputs } from '@qino/m/cms/pub/js/inputs.js';

/* ─── styles: module css adopted into the root ─────────────────────────────── */

/** A module stylesheet as constructed sheet; href is relative to the module dir. Such a sheet resolves
 *  url() against the document, so it is rebased onto the css file. */
const sheet = (href) => {
  const url = href.startsWith('@') ? import.meta.resolve(href) : new URL(ctx.moduleUrl + href, location.href).href;
  return fetch(url).then((r) => r.text()).then((css) => new CSSStyleSheet().replace(
    css.replace(/url\((["']?)(?!data:|https?:|\/)([^"')]+)\1\)/g, (_, _q, path) => `url("${new URL(path, url)}")`)));
};

// The CMS look of every <qino-cms>, in the order of the cascade: u2 as in the backend, the CMS chrome,
// and the site's chosen CMS UI on top.
const base = Promise.all([
  ...['norm/norm', 'base/base', 'classless/variables', 'classless/classless', 'classless/more']
    .map((name) => u2Sheet(import.meta.resolve(`@qino/u2/css/${name}.css`))),
  ...['cms/pub/css/ui.css', 'cms.frontend/pub/css/off.css',
    globalThis.qino?.cms?.uiModule && globalThis.qino.cms.uiModule + '/pub/ui.css'].filter(Boolean).map(sheet),
]);

customElements.define('qino-cms', class extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    // enhance() from here on loads and registers u2 elements in the markup below
    const shadow = attachShadow(this, { mode: 'open' });
    shadow.append(...this.childNodes); // markup inside, e.g. a notice in the page
    // enhance() adopts norm.css and base.css itself, the very same sheets: after that they move to their place
    base.then((sheets) => setTimeout(() => {
      shadow.adoptedStyleSheets = [...new Set([...sheets, ...shadow.adoptedStyleSheets])];
    }));
  }
  /** Anything mounting into the CMS root adds its stylesheet through here. */
  addStyle(href) { return addStyle(href); }
});

export const root = document.body.appendChild(document.createElement('qino-cms')).shadowRoot;
if (root.customElementRegistry) defineInputs(root.customElementRegistry); // the panel's own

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

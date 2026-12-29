/* Widget kernel. A widget is a module with its own content, behaviour and style. It renders no
  * frame: it announces `head` and `badge`, and the mounting code decides how to show them.
  *
  * Widgets are only created in code (state in a WeakMap, not attributes), so an injected
  * <qcms-widget> stays inert. */
import { html } from '@qino/pub/html.js';
import { ctx } from '@qino/pub/qino.js';

const states = new WeakMap();
const adopted = new WeakMap(); // root -> css already adopted there (widgets may share it)

// The stylesheet is adopted into the mount point's root, so widgets work in the panel, a dialog
// or the page.
const adopt = (el, css) => {
  const root = el.getRootNode();
  if (!css || !root.adoptedStyleSheets) return;
  const seen = adopted.get(root) ?? adopted.set(root, new Set()).get(root);
  if (seen.has(css)) return;
  seen.add(css);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  root.adoptedStyleSheets.push(sheet);
};

class Widget extends HTMLElement {
  #head = null; #badge = null;

  connectedCallback() {
    const s = states.get(this);
    if (!s) return; // not created by widget(): inert
    run(s);
  }
  disconnectedCallback() {
    const s = states.get(this);
    if (s) stop(s);
  }

  /** Head text. Accepts a promise, so t`` works straight. */
  set head(v) { Promise.resolve(v).then((text) => { this.#head = text; this.#announce(); }); }
  get head() { return this.#head; }

  /** Marker next to the head: a value, or `[{ text, class }, …]`. Falsy = none. No re-render. */
  set badge(v) { this.#badge = v; this.#announce(); }
  get badge() { return this.#badge; }

  #announce() {
    // Not bubbling, so nested widgets only reach their own frame.
    this.dispatchEvent(new CustomEvent('qcms-widget-head', {
      detail: { head: this.#head, badge: this.#badge },
    }));
  }

  /** Run the module again, optionally against a new context. */
  reload(context) {
    const s = states.get(this);
    if (!s) return;
    if (context) s.context = context;
    return run(s);
  }

  /** Content, through the server's html`` builder — interpolated promises are awaited. Parsed for the
    * registry of the root shown in, panel or page: our own innerHTML would always take the page's. */
  async html(strings, ...values) {
    const content = await html.async(strings, ...values);
    const { customElementRegistry } = this.getRootNode();
    const box = document.createElement('div', { customElementRegistry });
    box.innerHTML = content;
    this.replaceChildren(...box.childNodes);
    return this;
  }

  /** A child widget, without importing the kernel. The caller places it; it is removed with its parent. */
  widget(src, context = {}) { return widget(src, context); }

  /** Listener on the content, removed on reload and disconnect. `on(type, selector, fn)` delegates,
    * `on(type, fn)` doesn't. */
  on(type, selector, fn) {
    if (!fn) [selector, fn] = [null, selector];
    const signal = states.get(this)?.abort?.signal;
    this.addEventListener(type, (e) => {
      const el = selector ? e.target.closest?.(selector) : this;
      if (el) fn(el, e);
    }, { signal });
  }
}
customElements.define('qcms-widget', Widget);

async function stop(s) {
  s.gen++;
  s.abort?.abort();
  s.abort = null;
  const cleanup = s.cleanup;
  s.cleanup = null;
  try { await cleanup?.(); } catch (err) { console.error('widget cleanup failed', s.src, err); }
}

async function run(s) {
  await stop(s);
  const gen = s.gen;
  const signal = (s.abort = new AbortController()).signal;
  try {
    const mod = await import(s.src);
    if (gen !== s.gen) return; // a newer run started meanwhile
    if (mod.lazy && s.open === false) return;
    adopt(s.el, mod.css);
    const cleanup = await mod.default(s.el, { ...s.context, signal });
    if (gen !== s.gen) await cleanup?.();
    else s.cleanup = cleanup;
  } catch (err) {
    if (gen !== s.gen || err?.name === 'AbortError') return;
    console.error('widget failed', s.src, err);
    s.el.html`<u2-alert open variant=error>${err?.message ?? err}</u2-alert>`;
  }
}

/** After an update the server names module files under a new `m.<rev>/`. The open page stays with
 *  its own: a second copy of the modules it already runs would register everything twice. */
function ownUrl(src) {
  const url = new URL(src, import.meta.url), modules = ctx.appUrl + 'm.';
  if (url.origin === location.origin && url.pathname.startsWith(modules)) {
    url.pathname = ctx.moduleUrl + url.pathname.slice(modules.length).replace(/^[^/]*\//, '');
  }
  return url.href;
}

/** Create a widget from its module url; `context` is handed to the module unchanged. */
export function widget(src, context = {}) {
  const el = document.createElement('qcms-widget');
  states.set(el, { el, src: ownUrl(src), context, gen: 0, abort: null, cleanup: null });
  return el; // runs on connect
}

/** Frame widget `child` as a panel accordion; `name` keys its saved open state. */
export function section(title, name, child) {
  const el = document.createElement('details');
  const state = states.get(child);
  state.open = el.open = !!cms.panel.widgets.has(name)?.get({ silent: true });
  el.addEventListener('toggle', () => {
    if (state.open === el.open) return;
    state.open = el.open;
    cms.panel.widgets.item(name).set(el.open);
    if (el.open && child.isConnected) child.reload();
  });
  el.innerHTML = '<summary><span class=-title></span></summary>';
  el.firstElementChild.firstElementChild.textContent = title;
  child.className = '-content';
  child.setAttribute('widget', name);
  el.append(child);
  return el;
}

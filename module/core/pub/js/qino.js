// Client-side counterpart of the server-side `app`/`ctx`.
//
//   import { ctx } from "./qino.js";
//   ctx.lang / ctx.csrfToken / ctx.appUrl / ctx.moduleUrl / ctx.dev
//
// Only what the page knows about itself; imports nothing. The rest has its own modules:
// ./api.js, ./t.js, ./settings.js.

// The page's data — app url, csrf token —, where nothing read it yet: a frontend page loads no c1.js,
// which does so on the cms's pages. Without the token, every call that writes would be refused.
// An element with id="qino" is a global too: it holds the name, not the data.
const el = document.querySelector('#qino-data');
if ((!globalThis.qino || globalThis.qino instanceof Element) && el?.textContent) try { globalThis.qino = JSON.parse(el.textContent)?.qino; } catch { /* not json */ }

const appUrl = globalThis.qino?.appUrl ?? "/";

export const ctx = {
  lang: document.documentElement.getAttribute("lang"),
  appUrl,
  moduleUrl: globalThis.qino?.moduleUrl ?? appUrl + "m/",  // from the server, includes the asset revision
  dev: !!globalThis.qino?.dev,
  csrfToken: globalThis.qino?.csrfToken,
};

// server: import { getCtx } ... — in the browser there is only one ctx
export function getCtx() { return ctx; }

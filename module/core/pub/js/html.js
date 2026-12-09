/* html`` template builder, the same code on server and browser (SSR). Values are escaped unless
  * they are HtmlString; arrays are concatenated. */

const HEE = { "&": "&amp;", '"': "&quot;", "'": "&#039;", "<": "&lt;", ">": "&gt;" };
const SPECIAL = /[&"'<>]/;

/** Escape for HTML. Rarely needed — html`` escapes all values itself. */
export const hee = (str) => {
  const s = String(str ?? "");
  return SPECIAL.test(s) ? s.replace(/[&"'<>]/g, (c) => HEE[c]) : s; // fast path: nothing to escape
};

const ENTITY = /&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos|nbsp));/gi;
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Reverse of hee(): decodes basic named and numeric entities. Plain text, no parsing; escape again
 *  before putting it back into markup. */
export const unhee = (str) => String(str ?? "").replace(ENTITY, (m, dec, hex, name) => {
  if (name) return NAMED[name.toLowerCase()];
  const n = dec ? Number(dec) : parseInt(hex, 16);
  return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});

export class HtmlString {
  #html;
  constructor(html) { this.#html = String(html ?? ""); }
  get html() { return this.#html; }
  escaped() { return new HtmlString(hee(this.#html)); }
  toString() { return this.#html; }
}

// Strings, numbers, booleans, null and HtmlString render without awaiting; undefined for anything else.
const plainValue = (v) =>
  v instanceof HtmlString ? v.html
  : typeof v === "string" ? hee(v)
  : v == null ? ""
  : typeof v === "number" || typeof v === "boolean" ? String(v)
  : undefined;

// Arrays are concatenated: `<table>${rows.map((r) => html`<tr>…`)}</table>`. For a separator use
// html.join(). Values with an html() method render as their content; only HtmlString is markup, a
// string from html() stays text.
function htmlValue(v) {
  const s = plainValue(v);
  if (s !== undefined) return s;
  if (Array.isArray(v)) return v.map(htmlValue).join("");
  if (typeof v.html === "function") return htmlValue(v.html());
  if (typeof v.then === "function") throw new TypeError("html``: async value, use html.async``");
  return hee(v);
}

// Like htmlValue, but awaits promises, so html() may be async (e.g. a cms Node):
// html.async`<div>${node.cont("main")}</div>`.
const htmlValueAsync = (v) => plainValue(v) ?? resolveAsync(v);

async function resolveAsync(v) {
  v = await v;
  if (Array.isArray(v)) return (await Promise.all(v.map(htmlValueAsync))).join("");
  if (typeof v?.html === "function") return htmlValueAsync(v.html());
  return htmlValue(v);
}

function joinHtml(s, v, fn) {
  let out = s[0];
  for (let i = 0; i < v.length; i++) out += (fn ? fn(v[i]) : v[i]) + s[i + 1];
  return new HtmlString(out);
}

export function html(s, ...v) { return joinHtml(s, v, htmlValue); }

html.async = async (s, ...v) => joinHtml(s, await Promise.all(v.map(htmlValueAsync)));

// Like sql.raw/sql.join: raw() trusts a string, join() combines fragments (strings escaped,
// HtmlString kept) into one HtmlString.
html.raw = (v) => new HtmlString(v);
html.join = (parts, separator = "") => new HtmlString(Array.from(parts, htmlValue).join(separator));

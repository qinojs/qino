import { safeFetch } from "@qino/qino";
import { Parser } from "htmlparser2";

import type { App } from "@qino/qino";

/** Gets an address on the web. */
export type Reader = (url: string, signal: AbortSignal) => Promise<Response>;

const readers = new WeakMap<App, Reader>();
/** Read other websites this way: for an app that reaches none itself. */
export function setReader(app: App, reader: Reader): void { readers.set(app, reader); }

const PAGE_WAIT = 10_000;
const MAX_PAGES = 5; // below the first one
const MAX_TEXT = 12_000; // characters of all pages together
const MAX_LOGO = 1024 * 1024;

const SKIP = new Set(["script", "style", "noscript", "template", "svg", "select", "iframe"]);
const INLINE = new Set(["a", "abbr", "b", "cite", "em", "font", "i", "mark", "small", "span", "strong", "sub", "sup", "time", "u"]);
const NO_PAGE = /\.(?!html?$|php$|aspx?$)[a-z\d]{2,5}$/i;
/** Says nothing about what someone does. */
const DULL = /impress|imprint|datenschutz|privacy|protection|agb|terms|legal|login|anmeld|cookie|sitemap|warenkorb|cart/i;

/** The address in a text, if there is one: `www.example.com`, but no mail address. */
export function addressIn(text: string): string | undefined {
  const [found] = text.match(/(?<![\p{L}\d@.\/-])(?:https?:\/\/)?(?:[\p{L}\d-]+\.)+[a-z]{2,}(?![\p{L}\d@])(?:[:/?][^\s"'<>]*)?/u) ?? [];
  const url = found && URL.parse(/^https?:/.test(found) ? found : `https://${found}`);
  return url ? url.href : undefined;
}

/** What a page says: its title, description and lines, where it leads and what looks like its logo. */
export function scan(html: string, at: string) {
  const lines: string[] = [], links: string[] = [];
  let title = "", description = "", base = at, line = "", within = "", skip = 0, logo = "", icon = "";
  const end = () => { if (line.trim()) lines.push(line.replace(/\s+/g, " ").trim()); line = ""; };
  const url = (value = "") => URL.parse(value, base)?.href ?? "";
  new Parser({
    onopentag(name, a) {
      if (SKIP.has(name)) skip++;
      if (!INLINE.has(name)) end();
      if (name === "title") within = title ? "" : name;
      if (name === "base" && a.href) base = url(a.href);
      if (name === "meta" && /^(og:)?description$/i.test(a.name ?? a.property ?? "")) description ||= a.content ?? "";
      if (name === "link" && /apple-touch-icon/i.test(a.rel ?? "")) icon ||= url(a.href);
      if (name === "a" && a.href) links.push(url(a.href));
      if (name === "img" && a.src && !logo && /logo|brand|signet/i.test(`${a.src.startsWith("data:") ? "" : a.src} ${a.alt} ${a.class} ${a.id}`)) logo = url(a.src);
    },
    ontext(text) {
      if (within === "title") title += text;
      else if (!skip) line += text;
    },
    onclosetag(name) {
      if (SKIP.has(name)) skip--;
      if (name === "title") within = "";
      if (!INLINE.has(name)) end();
    },
  }, { decodeEntities: true }).end(html);
  end();
  return { title: title.trim(), description: description.trim(), lines, links, logo: logo || icon };
}

const host = (url: string) => URL.parse(url)?.hostname.replace(/^www\./, "");
const path = (url: string) => new URL(url).pathname.replace(/\/$/, "");

async function get(app: App, url: string, kind: RegExp) {
  const signal = AbortSignal.timeout(PAGE_WAIT);
  const res = await (readers.get(app)?.(url, signal) ?? safeFetch(url, { signal, headers: { accept: "text/html,image/*;q=.9" } }));
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok || !kind.test(type)) {
    await res.body?.cancel();
    throw new Error(`${url}: ${res.ok ? type : `HTTP ${res.status}`}`);
  }
  return { type, bytes: new Uint8Array(await res.arrayBuffer()) };
}

/** A page's HTML in its own charset, which old pages often name in a <meta> only. */
async function page(app: App, url: string) {
  const { type, bytes } = await get(app, url, /html/);
  const [, charset] = `${type} ${new TextDecoder("latin1").decode(bytes.subarray(0, 2048))}`.match(/charset\s*=\s*["']?([\w-]+)/i) ?? [];
  let decoder = new TextDecoder();
  try { decoder = new TextDecoder(charset); } catch { /* a charset nobody knows */ }
  return scan(decoder.decode(bytes), url);
}

/** What a website is about, from its page at `url` and the first ones it leads to, and its logo as a data url. */
export async function visit(app: App, url: string): Promise<{ about: string; logo?: string }> {
  const first = await page(app, url), paths = new Set([path(url)]);
  const next = first.links.filter((link) => {
    if (host(link) !== host(url) || NO_PAGE.test(path(link)) || DULL.test(link) || paths.has(path(link))) return false;
    return paths.add(path(link));
  }).slice(0, MAX_PAGES).map((link) => new URL(path(link) || "/", link).href);
  const [logo, ...others] = await Promise.all([
    first.logo ? logoOf(app, first.logo).catch(() => undefined) : undefined,
    ...next.map((link) => page(app, link).catch(() => undefined)),
  ]);
  const lines = new Set([first.title, first.description, ...first.lines]); // a menu repeats on every page
  for (const other of others) for (const line of other ? [other.title, ...other.lines] : []) lines.add(line);
  return { about: [...lines].filter(Boolean).join("\n").slice(0, MAX_TEXT), logo };
}

async function logoOf(app: App, url: string) {
  if (/^data:image\//.test(url)) return url;
  const { type, bytes } = await get(app, url, /^image\/(png|jpe?g|webp|gif|avif|svg\+xml)/i);
  if (bytes.length <= MAX_LOGO) return `data:${type.split(";")[0].trim()};base64,${bytes.toBase64()}`;
}

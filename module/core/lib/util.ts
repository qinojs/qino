import { sql } from "../deps.ts";
import { fs } from "./fs.ts";
import denoJson from "../../../deno.json" with { type: "json" };
// html`` is the same file in the browser (SSR): one implementation, two runtimes.
import { hee, html, HtmlString, unhee } from "../pub/js/html.js";

import type { Sql } from "../deps.ts";
import type { Manifest } from "./ModuleManager.ts";

export { hee, html, HtmlString, unhee };

/** CDN roots with version pin. */
export const u2Root: string = denoJson.imports["@qino/u2/"];
// jsr.io doesn't serve browsers (no CORS, text/html), so browser files import `@qino/item-cdn/`,
// the git tag of the same version.
export const itemRoot: string = denoJson.imports["@qino/item-cdn/"];

export function ensureSlash(v: string) { return v.endsWith("/") ? v : v + "/"; }

/** Cookie name prefix. `__Host-` requires Path=/, so fall back to `__Secure-` on sub-path mounts. */
export function cookiePrefix(secure: boolean, path: string): string {
  if (!secure) return "";
  return path === "/" ? "__Host-" : "__Secure-";
}

/** Header builders: each returns a [name, value] tuple for headers.set/append or HeadersInit. */
interface HeaderBuilders {
  contentDisposition(type: "inline" | "attachment", name: string): [string, string];
  setCookie(name: string, value: string, options: { path: string; secure: boolean; maxAge?: number }): [string, string];
}

export const header: HeaderBuilders = {
  /** Safe Content-Disposition: ASCII fallback + RFC 5987 filename* (no header injection). */
  contentDisposition(type: "inline" | "attachment", name: string): [string, string] {
    const ascii = name.replace(/[^\x20-\x7e]|["\\]/g, "_");
    const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return ["Content-Disposition", `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`];
  },
  /** Secure Set-Cookie (HttpOnly, SameSite=Lax, prefix). Optional Max-Age (seconds) for persistent cookies. */
  setCookie(name, value, { path, secure, maxAge }): [string, string] {
    const fullName = cookiePrefix(secure, path) + name;
    const parts = [`${fullName}=${value}`, `Path=${path}`];
    if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
    parts.push("HttpOnly;SameSite=Lax");
    if (secure) parts.push("Secure");
    return ["Set-Cookie", parts.join("; ")];
  },
};

/** Client IP. Trusts `hops` proxies from the right of x-forwarded-for; 0 = peer addr only (XFF ignored, unspoofable). */
export function clientIp(request: Request, peerAddr: string, hops = 0): string {
  if (hops <= 0) return peerAddr;
  const xff = request.headers.get("x-forwarded-for")?.split(",").map(s => s.trim()).filter(Boolean) ?? [];
  return xff[xff.length - hops] ?? peerAddr;
}

/** Is `host` in a list like "a.ch *.b.ch"? */
export const hostAllowed = (list: string, host: string): boolean =>
  list.split(/[\s,]+/).some((h) => h !== "" && (h === host || (h.startsWith("*.") && host.endsWith(h.slice(1)))));

export const unixTime = (): number => Math.floor(Date.now() / 1000);

/** Newest mtime below a directory, in unix seconds; 0 when it holds no files. */
export async function newestMtime(dir: string): Promise<number> {
  let newest = 0;
  try {
    await Promise.all((await fs.list(dir)).map(async e => {
      const path = `${dir}/${e.name}`;
      const time = e.isDirectory ? await newestMtime(path) : Math.floor((await fs.mtime(path) ?? 0) / 1000);
      if (time > newest) newest = time;
    }));
  } catch { /* no such directory */ }
  return newest;
}

/** To boolean. Settings are stored as text, so "false", "0" and "" are false. */
export const isOn = (v: unknown): boolean => !!v && v !== "0" && v !== "false";

/** Has no keys. Unlike Object.keys(o).length, builds no array. */
export function isEmptyObject(o: object): boolean {
  for (const _ in o) return false;
  return true;
}

/** Message of anything thrown. For an AggregateError (e.g. a failed connection) the inner errors'
 *  messages are used. */
export const errMsg = (e: unknown): string => {
  if (!(e instanceof Error)) return String(e);
  if (e.message) return e.message;
  const inner = e instanceof AggregateError ? e.errors.map(errMsg).filter(Boolean).join("; ") : e.cause ? errMsg(e.cause) : "";
  return inner || e.name;
};

/** HTML utilities */
/** An SVG `<use>` for a module-declared icon. */
export function moduleIcon(mod: { manifest: Manifest; modUrl: string } | undefined, fallback?: string): HtmlString | undefined {
  const file = "pub/module.svg";
  const url = mod?.manifest.files?.includes(file) ? mod.modUrl + file : fallback;
  if (url) return html`<use href="${url}#main" />`;
}

/* Control flow signals */
export class Output extends Error {
  body: BodyInit | undefined;
  status: number;
  headers: HeadersInit;
  isJson: boolean;
  constructor(body?: unknown, { status = 200, headers = {} }: { status?: number; headers?: HeadersInit } = {}) {
    super("output");
    this.isJson = typeof body === "object" && !(body instanceof ReadableStream || body instanceof Blob ||
      body instanceof FormData || body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body));
    this.body = this.isJson ? JSON.stringify(body) : body as BodyInit;
    this.status = status;
    this.headers = headers;
  }
  /** Response headers for this signal; JSON content-type as default, explicit headers win. */
  buildHeaders(): Headers {
    const headers = new Headers(this.headers);
    if (this.isJson && !headers.has("Content-Type")) headers.set("Content-Type", "application/json; charset=UTF-8");
    return headers;
  }
  toResponse(): Response {
    return new Response(this.body, { status: this.status, headers: this.buildHeaders() });
  }
}
export class Redirect extends Output {
  constructor(location: string, status = 302, headers: Record<string, string> = {}) { super(undefined, { status, headers: { ...headers, Location: location } }); }
}

// urlize
const TRANSLIT: Record<string, string> = {
  ä: "ae", ö: "oe", ü: "ue", Ä: "ae", Ö: "oe", Ü: "ue",
  ß: "ss", æ: "ae", œ: "oe", þ: "th", ð: "dh", "&": "and", "&amp;": "and",
};
// longest first: "&amp;" must win over "&"
const TRANSLIT_RE = new RegExp(
  Object.keys(TRANSLIT).sort((a, b) => b.length - a.length).map(RegExp.escape).join("|"), "g");
export function urlize(str: string): string {
  return str
    .replace(TRANSLIT_RE, m => TRANSLIT[m])
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** LIKE search by words: every word must match a `like` column (case-insensitive, wildcards
 *  escaped); `exact` columns match the whole input (ids, emails) — `id` columns only match
 *  32-bit integer inputs (Postgres rejects text or out-of-range numbers against integer).
 *  `order` ranks exact hits before prefix hits. Empty input gives neutral fragments. Qualified
 *  names ("m.subject") work. */
export function sqlSearch(input: string, like: string[], opt: { exact?: string[] } = {}): { where: Sql; order: Sql } {
  const trimmed = (input ?? "").trim(), term = trimmed.toLowerCase();
  const exact = opt.exact ?? [];
  if (!term || !(like.length + exact.length)) return { where: sql`${true}`, order: sql.raw("(SELECT NULL)") }; // Postgres refuses a bare constant in ORDER BY
  const id = (name: string) => sql.join(name.split(".").map(sql.id), ".");
  // '!' is a neutral escape char in every dialect's string literals.
  const words = term.split(/\s+/, 4).map((w) => w.replace(/[!%_]/g, "!$&"));
  const cols = like.map(f => sql`LOWER(${id(f)})`);
  const int = /^\d+$/.test(trimmed) && Number(trimmed) <= 2147483647 ? Number(trimmed) : null;
  const matched = exact.flatMap((f) => /(?:^|\.)id$/.test(f) ? (int == null ? [] : [sql`${id(f)} = ${int}`]) : [sql`${id(f)} = ${trimmed}`]);
  if (!cols.length && !matched.length) return { where: sql`${false}`, order: sql.raw("(SELECT NULL)") };

  const ors = [...matched];
  if (cols.length) ors.unshift(sql.join(words.map(w =>
    sql`(${sql.join(cols.map(f => sql`${f} LIKE ${"%" + w + "%"} ESCAPE '!'`), " OR ")})`), " AND "));

  const orders = [
    ...matched.map((e) => sql`${e} DESC`),
    ...cols.map(f => sql`${f} = ${term} DESC`),
    ...words.flatMap(w => cols.map(f => sql`${f} LIKE ${w + "%"} ESCAPE '!' DESC`)),
  ];
  return { where: sql`(${sql.join(ors, " OR ")})`, order: sql.join(orders) };
}

/**
 * Load an item.js item with all levels into a plain object. read() loads one level and .get()
 * returns only loaded values; this reads every level.
 */
// deno-lint-ignore no-explicit-any
export async function itemReadDeep(item: any): Promise<unknown> {
  await item.read();
  if (item.keys?.length) {
    const data: Record<string, unknown> = {};
    for (const key of item.keys) data[key] = await itemReadDeep(item.item(key));
    return data;
  }
  return item.get() ?? null;
}

/** Apply schema defaults and type coercion on item.js get event. */
// tobi: Schema defaults apply only to existing items. Do we need to act on this?
// deno-lint-ignore no-explicit-any
function itemGetIn(e: any) {
  const schema = e.target.schema;
  if (e.value == null && schema?.default !== undefined) e.value = schema.default;
  if (e.value == null || typeof e.value === 'object' || !schema?.type) return;

  if (schema.type === 'integer' || schema.type === 'number') {
    const num = Number(e.value);
    if (!Number.isNaN(num)) e.value = num;
  } else if (schema.type === 'boolean') e.value = isOn(e.value);
}

/** Enable schema-driven defaults on an item.js Item (attach listener for getIn events). */
// deno-lint-ignore no-explicit-any
export function enableItemSchemaDefaults(item: any): void {
  item.addEventListener('getIn', itemGetIn);
}

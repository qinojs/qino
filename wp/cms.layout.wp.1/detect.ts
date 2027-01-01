import { safeFetch } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { file as identityFile } from "@qino/qino/identity";
import { Parser } from "htmlparser2";

import type { App } from "@qino/qino";

const MAX_HTML = 1024 * 1024;
const MAX_LOGO = 1024 * 1024;
const TIMEOUT_MS = 10_000;

const COLOR_RE = /^(?:#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})|(?:rgb|hsl|oklch)a?\([^;{}<>]+\))$/i;
const SERIF_HINT = /\b(?:georgia|merriweather|playfair|lora|garamond|palatino|cambria|times|baskerville|crimson|(?<!-)serif)\b/i;
const MONO_HINT = /\b(?:mono|code|consolas|courier|fira code|jetbrains|inconsolata)\b/i;
const GENERIC_FAMILIES = new Set(["system-ui", "-apple-system", "blinkmacsystemfont", "oxygen-sans", "ubuntu", "cantarell", "helvetica neue", "sans-serif", "serif", "monospace", "ui-sans-serif", "ui-serif", "ui-monospace", "georgia", "cambria", "palatino", "garamond", "helvetica", "arial", "verdana", "tahoma", "trebuchet ms", "segoe ui", "roboto"]);

export type DetectedDesign = {
  primary?: string;
  accent?: string;
  bg?: string;
  fg?: string;
  font?: string;
  width?: string;
  radius?: string;
  container?: "normal" | "narrow" | "full";
  sidebar?: "none" | "left" | "right";
  widgets?: { kind: string; title: string; text: string }[];
  menuLinks?: Set<string>;
  blogHome?: boolean;
  narrowPosts?: boolean;
  logoUrl?: string;
  siteName?: string;
};

/** Resolve `var(--name, fallback)` recursively within a map of parsed CSS custom properties. */
function resolveVar(raw: string, vars: Map<string, string>, depth = 0): string {
  const val = raw.trim();
  if (!val || depth > 5) return val;
  const m = val.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/);
  if (!m) return val;
  const target = vars.get(m[1]);
  return target ? resolveVar(target, vars, depth + 1) : (m[2] ? resolveVar(m[2], vars, depth + 1) : "");
}

function cleanColor(raw: unknown, vars?: Map<string, string>): string | undefined {
  if (typeof raw !== "string") return;
  const resolved = vars ? resolveVar(raw, vars) : raw.trim();
  const val = resolved.replace(/!important$/i, "").trim();
  if (!COLOR_RE.test(val)) return;
  return expandHex(val);
}

/** Expand #rgb to #rrggbb so <input type=color> and identity accept it directly. */
function expandHex(val: string): string {
  const m = val.match(/^#([\da-f])([\da-f])([\da-f])$/i);
  return m ? `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase() : val;
}

/** Convert px/rem container width to a clean rem value (capped to sensible layout bounds). */
function normalizeWidth(raw: unknown): string | undefined {
  const m = String(raw ?? "").replace(/!important$/i, "").trim().match(/^(\d+(?:\.\d+)?)\s*(px|rem)?$/i);
  if (!m) return;
  const n = Number(m[1]), unit = (m[2] ?? "").toLowerCase();
  if (unit === "rem") return n >= 40 && n <= 125 ? `${n}rem` : undefined;
  if (n >= 640 && n <= 2000) return `${Number((n / 16).toFixed(2))}rem`;
}

/** Map an arbitrary WordPress font-family to a safe local/system stack (never loading remote fonts). */
function safeLocalFont(raw: unknown): string | undefined {
  const cleaned = String(raw ?? "").replace(/!important$/i, "").replace(/[;{}<>]/g, "").trim();
  if (!cleaned || /^(?:inherit|initial|unset)$/i.test(cleaned)) return;
  const parts = cleaned.split(",").map((p) => p.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  if (!parts.length) return;
  if (parts.every((p) => GENERIC_FAMILIES.has(p.toLowerCase()))) return parts.join(", ");
  if (MONO_HINT.test(cleaned)) return "ui-monospace, SFMono-Regular, Menlo, monospace";
  if (SERIF_HINT.test(cleaned)) return "Georgia, Cambria, 'Times New Roman', serif";
  return "system-ui, -apple-system, sans-serif";
}

const ASTRA_SIDEBAR: Record<string, "none" | "left" | "right"> = {
  "left-sidebar": "left", "right-sidebar": "right", "no-sidebar": "none",
};
const ASTRA_CONTAINER: Record<string, "normal" | "narrow" | "full"> = {
  "narrow-width-container": "narrow", "full-width-container": "full", "page-builder": "full",
  "normal-width-container": "normal", "boxed-container": "normal", "content-boxed-container": "normal", "plain-container": "normal",
};

/** Explicit page options take precedence over the theme's usual single-post layout. */
export function pageLayout(meta: Record<string, string>, narrowPost: boolean) {
  const container = meta["site-content-layout"] || meta["ast-site-content-layout"];
  const sidebar = meta["site-sidebar-layout"];
  return {
    container: Object.hasOwn(ASTRA_CONTAINER, container) ? ASTRA_CONTAINER[container] : narrowPost ? "narrow" : "",
    sidebar: Object.hasOwn(ASTRA_SIDEBAR, sidebar) ? ASTRA_SIDEBAR[sidebar] : narrowPost ? "none" : "",
  };
}

/** Extract theme colors, font, width, layout and logo from a WordPress homepage's delivered HTML/CSS. */
export function extractDesignFromHtml(html: string, baseUrl: string): DetectedDesign {
  let inStyle = false;
  let inTitle = false;
  let css = "";
  let title = "";
  let ogSiteName = "";
  let bodyClass = "";
  let logoUrl = "";
  let inLogoLink = false;
  const origin = URL.parse(baseUrl)?.origin, menuLinks = new Set<string>();
  const widgets: NonNullable<DetectedDesign["widgets"]> = [];
  let depth = 0, nav = 0, sidebar = 0, start = 0, heading = 0;
  let widget: typeof widgets[number] | undefined;
  let plainText = false;
  const resolveUrl = (href?: string) => href ? URL.parse(href, baseUrl)?.href ?? "" : "";

  new Parser({
    onopentag(name, attrs) {
      depth++;
      if (name === "nav" && !nav) nav = depth;
      if (nav && name === "a" && attrs.href) {
        const url = URL.parse(attrs.href, baseUrl);
        if (url && url.origin === origin) menuLinks.add(url.href);
      }
      // Only plain text from the shared sidebar. Never copy forms, scripts or a snapshot of a live list.
      if (!sidebar && (attrs.id === "secondary" || attrs.id === "sidebar" || attrs.itemtype?.endsWith("/WPSideBar"))) sidebar = depth;
      const classes = sidebar && attrs.class ? attrs.class.split(/\s+/) : [];
      if (sidebar && !widget && classes.includes("widget")) {
        start = depth;
        const kind = classes.find(c => c.startsWith("widget_"))?.slice(7) || "widget";
        widget = { kind, title: "", text: "" };
        plainText = kind === "text" || kind === "custom_html";
      }
      if (widget) {
        if (classes.includes("widget-title")) heading = depth;
        if ((depth !== start && !/^(?:h[1-6]|div|p|strong|b|i|em|span|br|small)$/.test(name)) ||
          "hidden" in attrs || attrs["aria-hidden"] === "true" || attrs.style) plainText = false;
        if (name === "br" || name === "p") widget.text += "\n";
      }
      if (name === "style") inStyle = true;
      else if (name === "title") inTitle = true;
      else if (name === "body" && attrs.class) bodyClass = attrs.class;
      else if (name === "meta" && attrs.property === "og:site_name" && attrs.content) ogSiteName ||= attrs.content.trim();
      else if (name === "a" && /\bcustom-logo-link\b/.test(attrs.class ?? "")) inLogoLink = true;
      else if (name === "img" && !logoUrl && attrs.src) {
        const cls = attrs.class ?? "";
        if (inLogoLink || /\b(?:custom-logo|site-logo|header-image)\b/.test(cls)) logoUrl = resolveUrl(attrs.src);
      }
    },
    ontext(text) {
      if (inStyle) css += text;
      else if (inTitle) title += text;
      else if (widget && heading) widget.title += text;
      else if (widget && plainText) widget.text += text;
    },
    onclosetag(name) {
      if (widget && start === depth) {
        widget.title = widget.title.trim();
        widget.text = plainText ? widget.text.split("\n").map(line => line.trim()).filter(Boolean).join("\n") : "";
        widgets.push(widget);
        widget = undefined;
      }
      if (heading === depth) heading = 0;
      if (sidebar === depth) sidebar = 0;
      if (nav === depth) nav = 0;
      depth--;
      if (name === "style") inStyle = false;
      else if (name === "title") inTitle = false;
      else if (name === "a") inLogoLink = false;
    },
  }, { decodeEntities: true }).end(html);

  // Collect CSS custom properties from inline styles
  const vars = new Map<string, string>();
  for (const m of css.matchAll(/(--[a-z0-9_-]+)\s*:\s*([^;{}]+?)\s*[;}]/gi)) {
    vars.set(m[1], m[2].trim());
  }

  const pickColor = (...names: string[]) => {
    for (const key of names) {
      const val = vars.get(key);
      if (!val) continue;
      const c = cleanColor(val, vars);
      if (c) return c;
    }
  };

  const classes = new Set(bodyClass.split(/\s+/).filter(Boolean));
  const plain = classes.has("ast-plain-container") || classes.has("ast-page-builder-template");
  // Direct rules fallback (e.g. Astra older dynamic CSS or body declarations)
  const link = css.match(/(?:^|[{}])\s*a\s*\{[^}]*?(?<![-\w])color\s*:\s*([^;{}]+)/i)?.[1];
  const body = Array.from(css.matchAll(/(?:^|[{}])\s*body\s*(?:,[^{}]*)?\{([^{}]*)/gi), m => m[1]).join(";");
  const out: DetectedDesign = {};
  if (classes.has("home") && classes.has("blog")) out.blogHome = true;
  if (menuLinks.size) out.menuLinks = menuLinks;
  if (widgets.length) out.widgets = widgets;
  if (classes.has("wp-theme-astra") && normalizeWidth(vars.get("--ast-narrow-container-width"))) out.narrowPosts = true;
  out.primary = cleanColor(link, vars) ?? pickColor("--ast-global-color-0", "--global-palette1", "--wp--preset--color--primary", "--wp--preset--color--accent", "--accent");
  out.accent = pickColor("--ast-global-color-1", "--global-palette2", "--wp--preset--color--secondary", "--wp--preset--color--accent-2");
  out.fg = pickColor("--ast-global-color-3", "--global-palette4", "--contrast", "--wp--preset--color--contrast")
    ?? cleanColor(body.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1], vars);
  out.bg = (plain ? pickColor("--ast-global-color-4") : undefined)
    ?? pickColor("--ast-global-color-5", "--ast-global-color-4", "--global-palette9", "--base-3", "--wp--preset--color--base")
    ?? cleanColor(body.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i)?.[1], vars);

  // Font family (mapped to local/system stack, never loading remote fonts)
  const fontRaw = vars.get("--wp--preset--font-family--body")
    ?? vars.get("--ast-body-font-family")
    ?? body.match(/(?:^|;)\s*font-family\s*:\s*([^;]+)/i)?.[1];
  if (fontRaw) out.font = safeLocalFont(resolveVar(fontRaw, vars));

  // Container width
  for (const width of [vars.get("--ast-normal-container-width"), vars.get("--ast-container-width"),
    vars.get("--global-content-width"), vars.get("--wp--style--global--content-size"),
    css.match(/\.(?:ast|grid)-container\s*\{[^}]*\bmax-width\s*:\s*([^;{}]+)/i)?.[1]]) {
    if (width) out.width = normalizeWidth(resolveVar(width, vars));
    if (out.width) break;
  }

  // Sidebar & container layout from WordPress body classes
  if (classes.has("ast-left-sidebar") || classes.has("left-sidebar")) out.sidebar = "left";
  else if (classes.has("ast-right-sidebar") || classes.has("right-sidebar")) out.sidebar = "right";
  else if (classes.has("ast-no-sidebar") || classes.has("no-sidebar")) out.sidebar = "none";

  if (classes.has("ast-narrow-container")) out.container = "narrow";
  else if (classes.has("ast-full-width-layout") || classes.has("ast-page-builder-template") || classes.has("full-width-content")) out.container = "full";
  else if (classes.has("ast-separate-container") || classes.has("ast-plain-container")) out.container = "normal";

  if (logoUrl && /^https?:\/\//i.test(logoUrl)) out.logoUrl = logoUrl;
  const siteName = ogSiteName || title.split(/\s+[–—|-]\s+/)[0]?.trim();
  if (siteName) out.siteName = siteName.slice(0, 191);

  return out;
}

/** Extract design values from an Astra Customizer JSON export or a WordPress theme.json file. */
export function extractDesignFromJson(jsonText: string): DetectedDesign {
  const data = JSON.parse(jsonText);
  if (!data || typeof data !== "object") return {};
  const out: DetectedDesign = {};

  // Astra Customizer Export/Import JSON (`customizer-settings` or direct `astra-settings` map)
  const astra = (data["customizer-settings"] && typeof data["customizer-settings"] === "object")
    ? data["customizer-settings"] as Record<string, unknown>
    : data as Record<string, unknown>;

  const palette = (astra["global-color-palette"] as { palette?: string[] } | undefined)?.palette;
  const vars = new Map<string, string>();
  if (Array.isArray(palette)) {
    palette.forEach((c, i) => { if (typeof c === "string") vars.set(`--ast-global-color-${i}`, c); });
  }

  out.primary = cleanColor(astra["theme-color"] ?? astra["link-color"] ?? palette?.[0], vars);
  out.accent = cleanColor(astra["link-h-color"] ?? palette?.[1], vars);
  out.fg = cleanColor(astra["text-color"] ?? palette?.[3], vars);
  const bgObj = astra["site-layout-outside-bg-obj-responsive"] as { desktop?: { "background-color"?: string } } | undefined;
  out.bg = cleanColor(bgObj?.desktop?.["background-color"] ?? palette?.[5] ?? palette?.[4], vars);
  out.font = safeLocalFont(astra["body-font-family"]);
  out.width = normalizeWidth(astra["site-content-width"]);
  out.sidebar = ASTRA_SIDEBAR[String(astra["site-sidebar-layout"] ?? "")];
  out.container = ASTRA_CONTAINER[String(astra["ast-site-content-layout"] ?? astra["site-content-layout"] ?? "")];

  // WordPress theme.json (`settings.color.palette`, `settings.layout.contentSize`, `styles.color`)
  const settings = data.settings as { color?: { palette?: { slug?: string; color?: string }[] }; layout?: { contentSize?: string } } | undefined;
  const styles = data.styles as { color?: { background?: string; text?: string }; typography?: { fontFamily?: string } } | undefined;
  if (Array.isArray(settings?.color?.palette)) {
    const bySlug = new Map(settings.color.palette.map((c) => [String(c.slug ?? "").toLowerCase(), String(c.color ?? "")]));
    out.primary ??= cleanColor(bySlug.get("primary") ?? bySlug.get("accent") ?? bySlug.get("accent-1"));
    out.accent ??= cleanColor(bySlug.get("secondary") ?? bySlug.get("accent-2") ?? bySlug.get("accent-3"));
    out.bg ??= cleanColor(bySlug.get("base"));
    out.fg ??= cleanColor(bySlug.get("contrast"));
  }
  out.bg ??= cleanColor(styles?.color?.background);
  out.fg ??= cleanColor(styles?.color?.text);
  out.font ??= safeLocalFont(styles?.typography?.fontFamily);
  out.width ??= normalizeWidth(settings?.layout?.contentSize);

  return out;
}

/** Read a bounded body from a Response to avoid memory spikes on oversized pages. */
async function readBounded(res: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
        break;
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.byteLength; }
  return out;
}

/** Fetch an operator-specified WordPress site URL via Qino's SSRF-protected safeFetch and extract design tokens. */
export async function fetchDesignFromUrl(rawUrl: string): Promise<DetectedDesign> {
  const normalized = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  const url = URL.parse(normalized);
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error("Invalid URL (http or https required)");
  }
  const res = await safeFetch(url.href, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "text/html,application/xhtml+xml;q=0.9" },
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${res.status} fetching ${url.hostname}`);
  }
  const type = res.headers.get("content-type") ?? "";
  if (!/html/i.test(type)) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Expected HTML, got ${type || "unknown content-type"}`);
  }
  const bytes = await readBounded(res, MAX_HTML);
  const html = new TextDecoder().decode(bytes);
  return extractDesignFromHtml(html, res.url || url.href);
}

/** Download an operator-approved logo image via safeFetch and store it as the site's identity logo. */
export async function importLogoFromUrl(app: App, logoUrl: string): Promise<boolean> {
  const res = await safeFetch(logoUrl, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "image/*" },
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    return false;
  }
  const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!/^image\/(png|jpe?g|webp|gif|avif|svg\+xml)$/.test(mime)) {
    await res.body?.cancel().catch(() => {});
    return false;
  }
  const bytes = await readBounded(res, MAX_LOGO + 1);
  if (!bytes.byteLength || bytes.byteLength > MAX_LOGO) return false;
  const old = await identityFile(app, "logo");
  const filename = URL.parse(logoUrl)?.pathname.split("/").pop()?.replace(/[^\w.-]/g, "") || "logo";
  const stored = await app.dbFiles.add(new File([bytes.slice().buffer], filename, { type: mime }));
  await stored.access(true);
  await app.db.table("identity_file").ensure({ name: "logo", file_id: stored.id });
  if (old && old.id !== stored.id && !await old.used()) await old.remove();
  return true;
}

/** Apply detected design values into Qino's native identity, wp.customizer, and cms.layout.wp.1 settings. */
export async function applyDesign(app: App, detected: DetectedDesign, { importLogo = false } = {}): Promise<string[]> {
  const applied: string[] = [];
  const brand = app.settings.identity.brand;

  if (app.modules.linked("wp.customizer")) {
    const customizer = app.settings["wp.customizer"];
    for (const key of ["primary", "accent", "bg", "fg", "font", "width", "radius"] as const) {
      if (!detected[key]) continue;
      await customizer[key](detected[key]);
      applied.push(key);
    }
  }
  if (detected.primary) await Promise.resolve(brand.primaryColor(detected.primary)).catch(() => {});
  if (detected.accent) await Promise.resolve(brand.accentColor(detected.accent)).catch(() => {});
  if (detected.bg) await Promise.resolve(brand.backgroundColor(detected.bg)).catch(() => {});

  if (app.modules.linked("cms.layout.wp.1") && (detected.container || detected.sidebar)) {
    const layout = await cms(app).layoutPage("cms.layout.wp.1");
    if (detected.container) { await layout.settings.container(detected.container); applied.push(`container:${detected.container}`); }
    if (detected.sidebar) { await layout.settings.sidebar(detected.sidebar); applied.push(`sidebar:${detected.sidebar}`); }
  }

  if (importLogo && detected.logoUrl) {
    if (await importLogoFromUrl(app, detected.logoUrl).catch(() => false)) applied.push("logo");
  }
  return applied;
}

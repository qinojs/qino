import { hee } from "../util.ts";

// Open Graph keys are RDFa properties, the rest (twitter:* too) are plain names
const PROPERTY = /^(og|article|book|profile|music|video|fb):/;

export class ResHtml {
  lang = "en";
  class: Set<string> = new Set();
  /** Trusted HTML appended verbatim to the document head. */
  head = "";
  title = "";
  titlePrefix = "";
  titleSuffix = "";
  /** Keyed by name; `og:*`, `article:*` etc. render as `property`. */
  meta: Record<string, string> = { viewport: "width=device-width" };
  link: Record<string, Record<string, string>> = {};
  styles: Set<string> = new Set();
  inlineStyles: InlineStyles = new InlineStyles();
  scripts: Set<string> = new Set();
  legacyScripts: Set<string> = new Set();
  inlineScripts: InlineScripts = new InlineScripts();
  importMap: Map<string, string> = new Map();
  /** Trusted HTML appended verbatim to the document body. */
  content = "";
  // deno-lint-ignore no-explicit-any
  #jsData?: Record<string, any>;
  // deno-lint-ignore no-explicit-any
  get jsData(): Record<string, any> { return this.#jsData ??= {}; }

  /** Turn import-map names in `scripts`, `styles` and `link` (`@u2/el/alert/alert.js`) into their
   *  urls, as the browser resolves an import: an exact entry, else the longest "/"-prefix. */
  resolve(): void {
    const links = Object.entries(this.link);
    if (!this.scripts.size && !this.styles.size && !links.length) return;
    const prefixes = [...this.importMap].filter(([k]) => k.endsWith("/")).sort((a, b) => b[0].length - a[0].length);
    const res = (url: string) => {
      const to = this.importMap.get(url);
      if (to) return to;
      for (const [prefix, base] of prefixes) if (url.startsWith(prefix)) return base + url.slice(prefix.length);
      if (!/^[./]/.test(url) && !URL.canParse(url)) console.warn(`ResHtml: "${url}" is not in the import map`);
      return url;
    };
    if (this.scripts.size) this.scripts = new Set([...this.scripts].map(res));
    if (this.styles.size) this.styles = new Set([...this.styles].map(res));
    if (links.length) this.link = Object.fromEntries(links.map(([url, attrs]) => [res(url), attrs]));
  }

  #renderHead() {
    const hasScripts = this.scripts.size || this.legacyScripts.size || this.inlineScripts.size;
    let ret = '<meta charset=utf-8>\n';

    for (const [key, value] of Object.entries(this.meta))
      if (value) ret += `<meta ${PROPERTY.test(key) ? "property" : "name"}="${hee(key)}" content="${hee(value)}">\n`;

    ret += `<title>${hee(this.titlePrefix + this.title + this.titleSuffix)}</title>\n`;

    // An import map can't be external, so it is inline and hashed like the scripts. Only emitted when
    // there are scripts (a classic script's dynamic import() counts).
    if (this.importMap.size && hasScripts)
      this.inlineScripts.set(jsonScript({ imports: Object.fromEntries(this.importMap) }), { type: "importmap" });

    let importmaps = "", inlinescripts = "";
    for (const [js, attr] of this.inlineScripts) {
      const tag = `<script${attrs({ type: "module", ...attr })}>${js}</script>\n`;
      if (attr.type === "importmap") importmaps += tag; else inlinescripts += tag;
    }

    ret += importmaps; // must precede anything that loads a module

    for (const [name, item] of Object.entries(this.link)) ret += `<link${attrs(item)} href="${hee(name)}">\n`;

    ret += this.head;

    for (const css of this.inlineStyles) ret += `<style>${css}</style>\n`;

    for (const url of this.styles) ret += `<link rel=stylesheet href="${hee(url)}">\n`;

    // only scripts read it, and it contains the csrf token
    if (this.#jsData && hasScripts) ret += `<script type=application/json id=qino-data>${jsonScript(this.#jsData)}</script>\n`;

    for (const url of this.legacyScripts) ret += `<script src="${hee(url)}"></script>\n`;
    for (const url of this.scripts) ret += `<script type=module src="${hee(url)}"></script>\n`;

    return ret + inlinescripts;
  }

  render(): string {
    return `<!DOCTYPE HTML>\n<html lang="${hee(this.lang)}"${this.class.size ? ` class="${hee([...this.class].join(" "))}"` : ""}>\n\t<head>${this.#renderHead()}\n\t<body>\n${this.content}\n`;
  }
}


/** Inline css blocks. `</style` is escaped, so it can't end the element. */
class InlineStyles extends Set<string> {
  override add(css: string): this {
    return super.add(css.replace(/<\/style/gi, "<\\/style"));
  }
}

/** Inline scripts keyed by body. `</script` is escaped, so it can't end the element. */
class InlineScripts extends Map<string, Record<string, string>> {
  override set(js: string, attr: Record<string, string> = {}): this {
    return super.set(js.replace(/<\/script/gi, "<\\/script"), attr);
  }
}

/** Attributes as HTML, skipping keys that aren't plain attribute names; empty values render as
 *  boolean attributes, plain words unquoted. */
const NAME = /^[a-zA-Z][\w-]*$/, WORD = /^[a-zA-Z]+$/;
function attrs(o: Record<string, string>) {
  let out = "";
  for (const k of Object.keys(o)) if (NAME.test(k)) out += ` ${k}${attrValue(o[k])}`;
  return out;
}
const attrValue = (v: string) => v === "" ? "" : WORD.test(v) ? `=${v}` : `="${hee(v)}"`;

/** JSON serialized safely for inlining into a <script> element (escapes `<` so `</script>` can't break out).
 *  Indented, to read it in the page source; compression takes back the whitespace. */
function jsonScript(value: unknown) {
  return JSON.stringify(value, null, 2).replace(/</g, "\\u003c");
}

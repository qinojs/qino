import { Tokenizer } from "htmlparser2";

type TagAttrs = Record<string, string>;

type ScanHandlers = {
  onOpen?: (name: string, attrs: TagAttrs, raw: string, selfClosing: boolean) => void;
  onClose?: (name: string, raw: string) => void;
  onText?: (text: string) => void;
  onComment?: (body: string, raw: string, isHtmlComment: boolean) => void;
  onOther?: (raw: string) => void;
};

/** Single-pass O(n) HTML tokenizer using `htmlparser2` that preserves exact source slices with zero gaps. */
export function scanHtml(src: string, h: ScanHandlers): void {
  let pos = 0, tagStart = 0, tagName = "", attrName = "", attrVal = "";
  let attrs: TagAttrs = {};
  const emitOther = (raw: string) => { if (raw) (h.onOther ?? h.onText)?.(raw); };
  const flushGap = (to: number) => { if (to > pos) { emitOther(src.slice(pos, to)); pos = to; } };
  const finishOpen = (end: number, selfClosing: boolean) => {
    const raw = src.slice(tagStart, pos = end + 1);
    h.onOpen ? h.onOpen(tagName, attrs, raw, selfClosing) : emitOther(raw);
  };
  const passThrough = (_s: number, end: number) => {
    const to = end < src.length && src[end] === ">" ? end + 1 : end;
    emitOther(src.slice(pos, pos = to));
  };
  const tok = new Tokenizer({ decodeEntities: false }, {
    onopentagname(s, e) { flushGap(tagStart = s - 1); tagName = src.slice(s, e).toLowerCase(); attrs = {}; attrName = ""; },
    onattribname(s, e) { attrName = src.slice(s, e).toLowerCase(); attrVal = ""; },
    onattribdata(s, e) { attrVal += src.slice(s, e); },
    onattribend() { if (attrName) attrs[attrName] = attrVal; attrName = ""; },
    onattribentity() {},
    onopentagend(e) { finishOpen(e, false); },
    onselfclosingtag(e) { finishOpen(e, true); },
    onclosetag(s, e) {
      flushGap(s - 2);
      const gt = src.indexOf(">", e);
      const raw = src.slice(s - 2, pos = gt >= 0 ? gt + 1 : src.length);
      h.onClose ? h.onClose(src.slice(s, e).toLowerCase(), raw) : emitOther(raw);
    },
    ontext(s, e) { flushGap(s); const t = src.slice(s, pos = e); h.onText ? h.onText(t) : emitOther(t); },
    ontextentity() {},
    oncomment(s, e, off) {
      const from = pos, to = e < src.length && src[e] === ">" ? e + 1 : e;
      const raw = src.slice(from, pos = to);
      const body = src.slice(s, Math.max(s, e - off));
      h.onComment ? h.onComment(body, raw, raw.startsWith("<!--")) : emitOther(raw);
    },
    ondeclaration: passThrough,
    onprocessinginstruction: passThrough,
    oncdata: passThrough,
    onend() { flushGap(src.length); },
  });
  tok.write(src);
  tok.end();
}

function addClasses(raw: string, classes: string[]): string {
  for (const cls of classes) {
    if (raw.includes(cls)) continue;
    raw = /\bclass=(["'])([^"']*)\1/i.test(raw)
      ? raw.replace(/\bclass=(["'])([^"']*)\1/i, `class=$1$2 ${cls}$1`)
      : raw.replace(/(\/?>)$/, ` class="${cls}"$1`);
  }
  return raw;
}

/** Strip Gutenberg block comment delimiters (`<!-- wp:... -->`) without crossing comment boundaries,
 *  preserving render-time layout justification/align classes on the immediately following element and cover dim opacity. */
export function cleanGutenbergHtml(html: string): string {
  if (!html.includes("<!--") && !html.includes("has-background-dim-")) return html.trim();
  const out: string[] = [];
  let pending: string[] = [];
  scanHtml(html, {
    onComment(body, raw, isHtmlComment) {
      pending = [];
      if (!isHtmlComment || !/^\s*\/?wp:[\w/-]+(?:\s|$)/.test(body)) { out.push(raw); return; }
      const trimmed = body.trim();
      if (trimmed.startsWith("/") || trimmed.endsWith("/")) return;
      const json = trimmed.match(/^wp:[\w/-]+\s+(\{[\s\S]*\})$/)?.[1];
      if (!json) return;
      try {
        const parsed = JSON.parse(json);
        const jc = parsed?.layout?.justifyContent;
        if (jc === "center" || jc === "right" || jc === "left" || jc === "space-between") pending.push(`is-content-justification-${jc}`);
        if (parsed?.align === "wide" || parsed?.align === "full") pending.push(`align${parsed.align}`);
      } catch { /* non-JSON block comment */ }
    },
    onOpen(_name, attrs, raw) {
      let tag = pending.length ? addClasses(raw, pending) : raw;
      pending = [];
      const dimMatch = attrs.class?.match(/\bhas-background-dim-(\d{1,3})\b/);
      if (dimMatch && !/\bopacity\s*:/i.test(attrs.style ?? "")) {
        const op = `opacity:${Math.min(100, Math.max(0, Number(dimMatch[1]))) / 100}`;
        tag = /\bstyle=(["'])([^"']*)\1/i.test(tag)
          ? tag.replace(/\bstyle=(["'])([^"']*)\1/i, (_, q: string, s: string) => `style=${q}${s.trimEnd().replace(/;?$/, ";")}${op}${q}`)
          : tag.replace(/(\/?>)$/, ` style="${op}"$1`);
      }
      out.push(tag);
    },
    onClose(_n, raw) { pending = []; out.push(raw); },
    onText(text) { if (/\S/.test(text)) pending = []; out.push(text); },
    onOther(raw) { pending = []; out.push(raw); },
  });
  return out.join("").trim();
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const INLINE_FMT = new Set(["b", "strong", "i", "em", "u", "s", "small", "mark", "del", "ins", "sub", "sup"]);
const BLOCK_TAGS = new Set([
  "p", "div", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "colgroup",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "figure", "figcaption", "hr", "section", "article",
  "pre", "header", "footer", "nav", "aside", "dl", "dt", "dd", "main", "address", "details", "summary",
  "form", "fieldset", "script", "style", "svg", "math", "iframe", "video", "audio", "canvas", "object",
  "noscript", "center", "textarea",
]);

/** Repair broken classic-editor HTML in O(n) using `htmlparser2`'s tokenizer while leaving intact HTML untouched,
 *  and wrap top-level blank-line-separated free text in `<p>` (WordPress `wpautop`). */
export function classicHtml(raw: string): string {
  const input = raw.replace(/\r\n?/g, "\n").trim();
  if (!input) return "";

  const out: string[] = [], inlineBuf: string[] = [], stack: string[] = [];
  const counts = new Map<string, number>();
  let inlineHasWrap = false;

  const isInlineMode = () => !stack.length || !!inlineBuf.length;
  const emit = (s: string) => { (isInlineMode() ? inlineBuf : out).push(s); };
  const closeStr = (t: string) => `</${t === "center" ? "div" : t}>`;
  const push = (t: string) => { stack.push(t); counts.set(t, (counts.get(t) ?? 0) + 1); };
  const close = (raw?: string) => {
    const t = stack.at(-1)!;
    emit(raw && t !== "center" ? raw : closeStr(t));
    stack.pop();
    const c = (counts.get(t) ?? 1) - 1;
    c > 0 ? counts.set(t, c) : counts.delete(t);
    return t;
  };
  const trimInlineEnd = () => {
    while (inlineBuf.length) {
      const trimmed = inlineBuf.at(-1)!.trimEnd();
      if (trimmed) { inlineBuf[inlineBuf.length - 1] = trimmed; return; }
      inlineBuf.pop();
    }
  };
  const flushInline = (wrap: boolean, sepAfter = "") => {
    if (!inlineBuf.length) { inlineHasWrap = false; return; }
    const joined = inlineBuf.join(""), shouldWrap = wrap && inlineHasWrap;
    inlineBuf.length = 0;
    inlineHasWrap = false;
    const trimmed = joined.trim();
    if (!trimmed) { if (joined && out.length) out.push(joined); return; }
    out.push(shouldWrap ? `<p>${trimmed}</p>` : joined);
    if (sepAfter) out.push(sepAfter);
  };

  scanHtml(input, {
    onOpen(name, _a, rawTag, selfClosing) {
      if (name === "font") return;
      const isVoid = selfClosing || VOID_TAGS.has(name);
      if (BLOCK_TAGS.has(name)) {
        let trim = true;
        while (stack.length && INLINE_FMT.has(stack.at(-1)!)) {
          if (trim && isInlineMode()) { trimInlineEnd(); trim = false; }
          close();
        }
        const top = stack.at(-1);
        if (top === "p" || (name === "li" && top === "li") || ((name === "dt" || name === "dd") && (top === "dt" || top === "dd"))
          || (name === "tr" && top === "tr") || ((name === "td" || name === "th") && (top === "td" || top === "th"))) {
          close();
        }
        // Only wrap leading inline content in `<p>` when no transparent container (like `<a>`) remains open around this block.
        flushInline(stack.length === 0);
        out.push(name === "center" ? `<div class="has-text-align-center">` : rawTag);
        if (!isVoid) push(name);
        return;
      }
      if (stack.length === 0 && !name.includes("-")) inlineHasWrap = true;
      emit(rawTag);
      if (!isVoid) push(name);
    },
    onClose(name, rawTag) {
      if (name === "font" || !counts.get(name)) return;
      while (stack.length) {
        if (close(stack.at(-1) === name ? rawTag : undefined) === name) break;
      }
    },
    onText(text) {
      if (stack.length > 0) { emit(text); return; }
      const parts = text.split(/\n{2,}/);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (/\S/.test(part)) { inlineHasWrap = true; inlineBuf.push(part.replace(/\n/g, "<br>")); }
        else if (inlineBuf.length && part) inlineBuf.push(part);
        else if (parts.length === 1) out.push(part);
        if (i < parts.length - 1) inlineBuf.length ? flushInline(true, "\n") : out.length && out.push("\n\n");
      }
    },
    onComment(_b, rawComment) { emit(rawComment); },
    onOther(rawOther) { emit(rawOther); },
  });

  while (stack.length) close();
  flushInline(true);
  return out.join("").trim();
}

const SC_RE = /\[(\/?)([a-z][\w-]*)((?:\s+[a-z_][\w-]*=(?:"[^"\n<\[]*"|'[^'\n<\[]*'|[^\s\[\]"'<]+))*)\s*(\/?)\]/g;
const SC_SKIP_TAGS = new Set(["code", "pre", "script", "style", "textarea"]);
const RAW_SKIP_TAGS = new Set(["script", "style", "textarea"]);

/** Track nested literal/skip tags so broken or mismatched markup recovers cleanly at enclosing tag or block boundaries. */
function skipTracker(extra?: (name: string, attrs: TagAttrs) => boolean) {
  const stack: string[] = [];
  const inRaw = () => stack.length > 0 && RAW_SKIP_TAGS.has(stack[0]);
  const closeInline = () => { while (stack.length && !BLOCK_TAGS.has(stack.at(-1)!)) stack.pop(); };
  return {
    get depth() { return stack.length; },
    beforeOpen(name: string) { if (!inRaw() && BLOCK_TAGS.has(name) && !SC_SKIP_TAGS.has(name)) closeInline(); },
    afterOpen(name: string, attrs: TagAttrs, selfClosing: boolean) {
      if (!inRaw() && !selfClosing && !VOID_TAGS.has(name) && (SC_SKIP_TAGS.has(name) || extra?.(name, attrs) || (stack.length && name === stack.at(-1)))) stack.push(name);
    },
    close(name: string) {
      if (inRaw()) { if (name === stack[0]) stack.length = 0; return; }
      const idx = stack.lastIndexOf(name);
      if (idx >= 0) stack.length = idx;
      else if (BLOCK_TAGS.has(name)) closeInline();
    },
  };
}

/** Whole-fragment converters cannot distinguish examples from executable shortcodes.
 * Keep literal regions opaque until the surrounding fragment has been converted. */
export function maskLiterals(source: string) {
  if (!source.includes("[[") && !source.includes("<")) return { html: source, restore: (text: string) => text };
  const saved: string[] = [];
  const prefix = source.includes("\uE000") ? crypto.randomUUID() : "\uE000";
  const token = new RegExp(prefix + "(\\d+)\uE001", "g");
  const hide = (text: string) => prefix + saved.push(text) + "\uE001";
  const restore = (text: string) => saved.length ? text.replace(token, (_, n) => saved[Number(n) - 1]) : text;
  const parts: string[] = [];
  const skip = skipTracker();
  const emit = (raw: string) => parts.push(skip.depth ? hide(raw) : raw);
  scanHtml(source, {
    onOpen(name, attrs, raw, selfClosing) {
      skip.beforeOpen(name);
      emit(raw);
      skip.afterOpen(name, attrs, selfClosing);
    },
    onClose(name, raw) {
      skip.close(name);
      emit(raw);
    },
    onOther: emit,
    onText(text) {
      if (skip.depth) emit(text);
      else parts.push(text.replace(/\[\[(?:(?!\[\[)[\s\S])*?\]\]/g, hide));
    },
  });
  return { html: parts.join(""), restore };
}

const MARKER_SPAN_RE = /<span\s+class=["']?wp-shortcode["']?\s*>([^<]*)<\/span>/g;

/** Only explicit attributes, self-closing syntax or an actual pair identify a shortcode. */
function shortcodes() {
  const opens = new Map<string, number[]>();
  const matched = new Set<number>();
  const add = (m: RegExpMatchArray, index: number) => {
    const [, closing, tag, attrs, single] = m;
    if (!closing) {
      if (!single) opens.getOrInsertComputed(tag, () => []).push(index);
      if (attrs || single) matched.add(index);
    } else if (!attrs && !single) {
      const start = opens.get(tag)?.pop();
      if (start !== undefined) matched.add(start).add(index);
      return start;
    }
  };
  return { add, matched };
}

/** Single-pass shortcode detection and wrapping: recognizes unambiguous WordPress shortcodes once,
 *  leaving editorial brackets like '[sic]' or '[bitte ergänzen]' untouched. */
export function processShortcodes(html: string): { html: string; shortcodes: string[] } {
  if (!html.includes("[")) return { html, shortcodes: [] };
  const chunks: string[] = [];
  const tags = new Map<number, string>();
  const { add, matched } = shortcodes();
  const skip = skipTracker((name, attrs) => name === "span" && /\bwp-shortcode\b/.test(attrs.class ?? ""));
  scanHtml(html, {
    onOpen(name, attrs, raw, selfClosing) {
      skip.beforeOpen(name);
      chunks.push(raw);
      skip.afterOpen(name, attrs, selfClosing);
    },
    onClose(name, raw) { skip.close(name); chunks.push(raw); },
    onOther(raw) { chunks.push(raw); },
    onText(text) {
      if (skip.depth || !text.includes("[")) { chunks.push(text); return; }
      let pos = 0;
      for (const m of text.matchAll(SC_RE)) {
        const start = m.index, end = start + m[0].length;
        if (text[start - 1] === "[" && text[end] === "]") {
          chunks.push(text.slice(pos, start - 1), m[0]);
          pos = end + 1;
          continue;
        }
        chunks.push(text.slice(pos, start));
        const open = add(m, chunks.length);
        if (open !== undefined && text[end] === "]" && chunks[open - 1].endsWith("[")) {
          matched.delete(open);
          matched.delete(chunks.length);
          chunks[open - 1] = chunks[open - 1].slice(0, -1);
          chunks.push(m[0]);
          pos = end + 1;
          continue;
        }
        if (!m[1]) tags.set(chunks.length, m[2]);
        chunks.push(m[0]);
        pos = end;
      }
      chunks.push(text.slice(pos));
    },
  });
  const found = new Set<string>();
  for (const [i, tag] of tags) if (matched.has(i)) found.add("[" + tag + "]");
  for (const i of matched) chunks[i] = '<span class="wp-shortcode">' + chunks[i] + '</span>';
  return { html: chunks.join(""), shortcodes: [...found] };
}

/** Strip hidden shortcode placeholders for public visitors using the exact same shortcode rule,
 *  preserving spans whose text an editor replaced with ordinary content. */
export function stripShortcodes(html: string): string {
  if (!html.includes("wp-shortcode")) return html;
  const { add, matched } = shortcodes();
  for (const span of html.matchAll(MARKER_SPAN_RE)) {
    const inner = span[1].trim();
    const m = inner.matchAll(SC_RE).next().value;
    if (m && m[0] === inner) add(m, span.index);
  }
  if (!matched.size) return html;
  const stripped = html.replace(MARKER_SPAN_RE, (whole, _, i) => matched.has(i) ? "\0" : whole);
  return stripped.replace(/<p>\s*\0[\s\0]*<\/p>/g, "").replaceAll("\0", "");
}

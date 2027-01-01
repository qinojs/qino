import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { resolve, sep } from "node:path";

import { hee, pwVerify, sql, unhee, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { videoEmbed } from "@qino/qino/cms.cont.video.embed";
import { invalidateCache } from "@qino/qino/seo";

import { cleanSlug, ensureReusableBlock } from "../cms.cont.wp.reusable/plugin.ts";
import { applyDesign, fetchDesignFromUrl, pageLayout } from "../cms.layout.wp.1/detect.ts";
import { expand, fieldTaxonomies, matches, matchesBlock, valueFields } from "../wp.acf/fields.ts";
import { fromMeta } from "../wp.acf/meta.ts";
import { definitions, getPageFields, setPageFields } from "../wp.acf/mod.ts";
import { upsertFileMeta } from "../wp.media/mod.ts";
import { protectedPageVersions, setPagePassword } from "../wp.password/mod.ts";
import { assignTerm, ensureTerm, slugify } from "../wp.taxonomy/mod.ts";
import { upsertPageMeta } from "../wp.workflow/mod.ts";
import { classicHtml, cleanGutenbergHtml, maskLiterals, processShortcodes } from "./html.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { classicHtml } from "./html.ts";

type WxrComment = {
  origId: number;
  origParent: number;
  author: string;
  email: string;
  body: string;
  approved: boolean;
  created: number;
  type: string;
  rating: number;
};

type WxrItem = {
  origId: number;
  origParent: number;
  title: string;
  slug: string;
  oldSlugs: string[];
  link: string;
  type: string;
  status: string;
  sticky: boolean;
  password: string;
  thumbnailId: number;
  meta: Record<string, string>;
  rawContent: string;
  content: string;
  excerpt: string;
  pubDate: number;
  author: string;
  terms: { taxonomy: string; slug: string; name: string }[];
  visibility: string[];
  comments: WxrComment[];
  commentsOpen: boolean;
  /** Polylang: the item's language and the group of its translations */
  lang: string;
  translations: string;
  skippedWidgets: string[];
};

const stripCdata = (s: string) => s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").replaceAll("]]]]><![CDATA[>", "]]>");

const TAG_RE = new Map<string, RegExp>();

function tagValue(xml: string, tag: string): string {
  let re = TAG_RE.get(tag);
  if (!re) {
    re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
    TAG_RE.set(tag, re);
  }
  const m = xml.match(re);
  if (!m) return "";
  const raw = m[1].trim();
  if (!raw.startsWith("<![CDATA[")) return unhee(tag === "wp:post_password" ? m[1] : raw);
  if (tag === "wp:post_password") return stripCdata(raw);
  const text = stripCdata(raw).trim();
  return tag === "title" ? text.replaceAll("&amp;", "&") : text;
}

/** Milliseconds of a WordPress date: the `_gmt` fields are UTC without saying so. */
const parseTime = (gmt: string, fallback: string) => Date.parse(gmt ? gmt.replace(" ", "T") + "Z" : fallback);

/** Read natural pixel dimensions of PNG, GIF, JPEG, or WebP from the file header (no external process). */
async function readImageSize(filePath: string): Promise<{ w: number; h: number } | undefined> {
  if (!filePath) return;
  let fh;
  try {
    fh = await open(filePath, "r");
    const buf = new Uint8Array(65536);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    if (bytesRead < 24) return;
    const view = new DataView(buf.buffer, buf.byteOffset, bytesRead);
    // PNG
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { w: view.getUint32(16), h: view.getUint32(20) };
    }
    // GIF
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
      return { w: view.getUint16(6, true), h: view.getUint16(8, true) };
    }
    // WebP
    if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50 && bytesRead >= 30) {
      const chunk = String.fromCharCode(buf[12], buf[13], buf[14], buf[15]);
      if (chunk === "VP8X") return { w: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)), h: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)) };
      if (chunk === "VP8 " && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) return { w: view.getUint16(26, true) & 0x3fff, h: view.getUint16(28, true) & 0x3fff };
      if (chunk === "VP8L" && buf[20] === 0x2f) {
        const b = view.getUint32(21, true);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
    }
    // JPEG
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < bytesRead) {
        if (buf[i] !== 0xff) { i++; continue; }
        while (i < bytesRead && buf[i] === 0xff) i++;
        if (i >= bytesRead) break;
        const marker = buf[i++];
        if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if (i + 2 > bytesRead) break;
        const segLen = view.getUint16(i);
        if (segLen < 2) break;
        if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
          if (i + 7 <= bytesRead) return { h: view.getUint16(i + 3), w: view.getUint16(i + 5) };
          break;
        }
        i += segLen;
      }
    }
  } catch { /* unreadable or unsupported format */ } finally {
    await fh?.close().catch(() => {});
  }
}

const normMediaKey = (raw: string) => {
  const noQuery = raw.split(/[?#]/, 1)[0];
  const m = noQuery.match(/^https?:\/\/([^/]+)(\/.*)$/i);
  return m ? `//${m[1].toLowerCase()}${decodePath(m[2])}` : decodePath(noQuery);
};

const WP_SIZE_RE = /(?:-\d+x\d+|-scaled|-rotated|-e\d{10,})(\.[a-z0-9]{2,5})$/i;

function stripWpSize(key: string): string {
  let out = key;
  for (let i = 0; i < 2; i++) {
    const next = out.replace(WP_SIZE_RE, "$1");
    if (next === out) break;
    out = next;
  }
  return out;
}

/** `[caption]` (classic editor) as the figure WordPress renders it. */
export const captions = (html: string) => html.replace(/\[caption\b[^\[\]]*\]\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)((?:(?!\[caption\b)[\s\S])*?)\[\/caption\]/g,
  (_, img, text) => `<figure>${img}${text.trim() ? `<figcaption>${text.trim()}</figcaption>` : ""}</figure>`);

type AttachmentInfo = { url: string; alt: string; caption: string; lang?: string };

const attFigure = (att: AttachmentInfo, { rewrites, withCaption = true, thumbnail = false }: {
  rewrites?: Map<string, string>; withCaption?: boolean; thumbnail?: boolean;
}) =>
  `<figure class="wp-block-image${thumbnail ? " size-thumbnail" : ""}"><img src="${hee(rewrites?.get(att.url) ?? att.url)}" alt="${hee(att.alt)}">${withCaption && att.caption ? `<figcaption>${hee(att.caption)}</figcaption>` : ""}</figure>`;

/** `[gallery ids="1,2,3"]` (classic editor) as a Gutenberg-style figure gallery using parsed attachments. */
function galleries(html: string, attachments: Map<number, AttachmentInfo>, rewrites: Map<string, string>, onAttachment?: (id: number, att: AttachmentInfo) => void) {
  return html.replace(/\[gallery\b([^\[\]]*)\]/gi, (whole, attrs: string) => {
    const ids = attrs.match(/\bids=["']?([\d,\s]+)["']?/i)?.[1];
    if (!ids) return whole;
    const cols = Number(attrs.match(/\bcolumns=["']?(\d+)["']?/i)?.[1]);
    const thumbnail = (scAttr(attrs, "size") || "thumbnail") === "thumbnail";
    const colsCls = cols >= 1 && cols <= 6 ? ` columns-${cols}` : "";
    const figures: string[] = [];
    for (const raw of ids.split(",")) {
      const id = Number(raw.trim());
      const att = attachments.get(id);
      if (!att) continue;
      onAttachment?.(id, att);
      figures.push(attFigure(att, { rewrites, thumbnail }));
    }
    return figures.length ? `<figure class="wp-block-gallery has-nested-images${colsCls}">${figures.join("")}</figure>` : whole;
  });
}

function scAttr(attrs: string, name: string): string {
  const m = attrs.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s\\]]+))`, "i"));
  return m ? unhee(m[1] ?? m[2] ?? m[3] ?? "") : "";
}

/** General rules for classic page-builder shortcodes (WPBakery `[vc_*]` and Shortcodes Ultimate `[su_*]`):
 *  unwrap layout containers, turn accordions/tabs/boxes/buttons/images into plain HTML, leave unknown ones intact. */
export function builderShortcodes(html: string, attachments = new Map<number, AttachmentInfo>(), rewrites = new Map<string, string>(), onAttachment?: (id: number, att: AttachmentInfo) => void): string {
  if (!/\[(?:vc|su)_/i.test(html)) return html;
  let out = html
    .replace(/\[(?:vc_separator|su_divider)\b[^\[\]]*\/?\]/gi, "<hr>")
    .replace(/\[vc_single_image\b([^\[\]]*)\/?\]/gi, (whole, attrs: string) => {
      const id = Number(scAttr(attrs, "image"));
      const att = attachments.get(id);
      if (!att) return whole;
      onAttachment?.(id, att);
      return attFigure(att, { rewrites, withCaption: scAttr(attrs, "add_caption") === "yes" });
    })
    .replace(/\[vc_btn\b([^\[\]]*)\/?\]/gi, (_, attrs: string) => {
      const title = scAttr(attrs, "title") || "Link";
      const rawUrl = scAttr(attrs, "link").match(/(?:^|\|)url:([^|]*)/)?.[1] ?? "";
      const url = rawUrl ? decodePath(rawUrl) : "#";
      return `<p><a class=btn href="${hee(url)}">${hee(title)}</a></p>`;
    });

  // Inside-out pass for paired shortcodes (handles nested rows/columns/tabs/accordions)
  const paired = /\[(vc_row|vc_row_inner|vc_column|vc_column_inner|vc_column_text|vc_tta_accordion|vc_tta_tabs|vc_tta_tour|vc_tta_section|vc_message|su_row|su_column|su_accordion|su_tabs|su_tab|su_spoiler|su_box|su_note|su_list|su_button)\b([^\[\]]*)\]((?:(?!\[(?:\/)?\1\b)[\s\S])*?)\[\/\1\]/gi;
  for (let pass = 0; pass < 8; pass++) {
    const next = out.replace(paired, (_, rawTag: string, attrs: string, inner: string) => {
      const tag = rawTag.toLowerCase();
      const title = scAttr(attrs, "title");
      if (tag === "su_spoiler" || tag === "vc_tta_section" || tag === "su_tab") return `<div>${title ? `<h3>${hee(title)}</h3>` : ""}${inner}</div>`;
      if (tag === "su_box") return `<blockquote>${title ? `<p><strong>${hee(title)}</strong></p>` : ""}${inner}</blockquote>`;
      if (tag === "su_note" || tag === "vc_message") return `<blockquote>${/^\s*<(?:p|h[1-6]|ul|ol|div)\b/i.test(inner) ? inner : `<p>${inner}</p>`}</blockquote>`;
      if (tag === "su_button") return `<a class=btn href="${hee(scAttr(attrs, "url") || "#")}">${inner}</a>`;
      if (tag === "vc_row" || tag === "vc_row_inner" || tag === "su_row") {
        return !/\[contact-form-7\b|\[embed\b/i.test(inner) && (inner.includes('class="wp-block-column"') || /\[(?:vc|su)_column\b/i.test(inner))
          ? `<div class="wp-block-columns">${inner}</div>` : inner;
      }
      if (tag === "vc_column" || tag === "vc_column_inner" || tag === "su_column") {
        return !/\[contact-form-7\b|\[embed\b/i.test(inner) ? `<div class="wp-block-column">${inner}</div>` : inner;
      }
      return inner;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

/** The first embed in it: a block (`wp:embed`, older `wp:core-embed/…`), an `[embed]` shortcode or a video link on its own line. */
function findEmbed(html: string): { index: number; length: number; url: string } | undefined {
  const m = html.match(/<!--\s*wp:(embed|core-embed\/[\w-]+)(?:\s+(\{(?:(?!-->)[\s\S])*?\}))?\s*-->(?:(?!<!--\s*wp:)[\s\S])*?<!--\s*\/wp:\1\s*-->|\[embed\b[^\[\]]*\]\s*(https?:\/\/[^\s\[\]<>]+)\s*\[\/embed\]|^[ \t]*(?:<p>)?(https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be|vimeo\.com)\/[^\s<]+)(?:<\/p>)?[ \t]*$/m);
  if (!m) return;
  let url = m[3] ?? unhee(m[4]);
  try { url ||= String(JSON.parse(m[2] ?? "{}").url ?? ""); }
  catch { /* no attributes */ }
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return;
  return { index: m.index!, length: m[0].length, url };
}

/** What Yoast or Rank Math keep for search engines and shared links. A value with template variables
 *  (`%%title%% %%sep%% %%sitename%%`) is the plugin's default: Qino makes its own. */
function seoMeta(meta: Record<string, string>) {
  const own = (...keys: string[]) => keys.map((key) => meta[key]?.trim()).find((value) => value && !/%[\w-]+%/.test(value)) ?? "";
  const noindex = meta["_yoast_wpseo_meta-robots-noindex"] === "1" || !!meta.rank_math_robots?.includes("noindex");
  const nofollow = meta["_yoast_wpseo_meta-robots-nofollow"] === "1" || !!meta.rank_math_robots?.includes("nofollow");
  return {
    title: own("_yoast_wpseo_title", "rank_math_title"),
    description: own("_yoast_wpseo_metadesc", "rank_math_description"),
    shareTitle: own("_yoast_wpseo_opengraph-title", "rank_math_facebook_title"),
    shareDescription: own("_yoast_wpseo_opengraph-description", "rank_math_facebook_description"),
    noindex,
    nofollow,
    robots: noindex || nofollow ? `${noindex ? "noindex" : "index"}, ${nofollow ? "nofollow" : "follow"}` : "",
  };
}

/** Taxonomies WordPress and its plugins keep for themselves: the menu, the theme, Polylang's languages and
 *  translation groups, WooCommerce's product types and visibility. */
const BOOKKEEPING = new Set(["nav_menu", "wp_theme", "wp_template_part_area", "language", "post_translations",
  "term_language", "term_translations", "product_type", "product_visibility"]);

/** Without what WooCommerce renders itself: its shortcodes and blocks (cart, checkout, my account). */
function withoutWoo(raw: string) {
  const { html, restore } = maskLiterals(raw);
  return restore(html
    .replace(/<!--\s*wp:(woocommerce\/[\w-]+)[^>]*?\/-->|<!--\s*wp:(woocommerce\/[\w-]+)[\s\S]*?<!--\s*\/wp:\2\s*-->/g, "")
    .replace(/\[woocommerce_(?:cart|checkout|my_account)\b[^\[\]]*\]/g, ""));
}

/** Extract `<wp:postmeta>` value for a given meta key inside an `<item>` block. */
function postMeta(block: string, oldSlugs?: string[]) {
  const pairs = [];
  for (const [, entry] of block.matchAll(/<wp:postmeta>([\s\S]*?)<\/wp:postmeta>/gi)) {
    const raw = entry.match(/<wp:meta_value>([\s\S]*?)<\/wp:meta_value>/i)?.[1] ?? "";
    const value = raw.startsWith("<![CDATA[") ? stripCdata(raw) : unhee(raw);
    const key = tagValue(entry, "wp:meta_key");
    if (key === "_wp_old_slug") oldSlugs?.push(decodePath(value));
    pairs.push([key, value]);
  }
  return Object.fromEntries(pairs);
}

/** HTML of an Elementor layout (`_elementor_data`): common widgets as plain semantic HTML in document order,
 *  multi-column sections as responsive columns. Unhandled widget types are collected in `skipped` so nothing is lost silently. */
export function elementorHtml(json: string, { attachments, skipped, protectedMedia, fallback = "" }: { attachments?: Map<number, AttachmentInfo>; skipped?: Set<string>; protectedMedia?: Set<number>; fallback?: string } = {}): string {
  let tree: unknown;
  try { tree = JSON.parse(json); }
  catch { return fallback; }
  const linkWrap = (inner: string, url?: string) => url ? `<a href="${hee(url)}">${inner}</a>` : inner;
  const imgMeta = (img: { id?: unknown; url?: string; alt?: string } | undefined) => {
    const att = attachments?.get(Number(img?.id) || 0);
    if (protectedMedia?.has(Number(img?.id))) return { url: "", alt: "", caption: "" };
    return { url: img?.url || att?.url || "", alt: img?.alt || att?.alt || "", caption: att?.caption || "" };
  };
  const renderEl = (el: any): string => {
    if (!el || typeof el !== "object") return "";
    if (el.elType === "widget") {
      const s = el.settings ?? {};
      const type = String(el.widgetType ?? "");
      switch (type) {
        case "heading": {
          const tag = /^h[1-6]$/.test(s.header_size) ? s.header_size : "h2";
          return s.title ? `<${tag}>${linkWrap(s.title, s.link?.url)}</${tag}>` : "";
        }
        case "text-editor": return s.editor || "";
        case "html": return s.html || "";
        case "shortcode": return s.shortcode || "";
        case "image": {
          const img = imgMeta(s.image);
          if (!img.url) return "";
          const caption = s.caption_source === "custom" ? s.caption : s.caption_source === "attachment" ? img.caption : "";
          const tag = linkWrap(`<img src="${hee(img.url)}" alt="${hee(img.alt)}">`, s.link?.url);
          return `<figure class="wp-block-image has-text-align-center">${tag}${caption ? `<figcaption>${hee(caption)}</figcaption>` : ""}</figure>`;
        }
        case "button": return s.text ? `<p><a class=btn href="${hee(s.link?.url || "#")}">${hee(s.text)}</a></p>` : "";
        case "divider": return "<hr>";
        case "video": { const url = s.youtube_url || s.vimeo_url; return url ? `[embed]${url}[/embed]` : ""; }
        case "accordion":
        case "toggle":
        case "tabs": {
          const items = Array.isArray(s.tabs) ? s.tabs : [];
          return items.map((t: any) => `<div>${t.tab_title ? `<h3>${hee(t.tab_title)}</h3>` : ""}${t.tab_content ?? ""}</div>`).join("\n");
        }
        case "icon-list": {
          const items = (Array.isArray(s.icon_list) ? s.icon_list : []).filter((it: any) => it?.text);
          return items.length ? `<ul>${items.map((it: any) => `<li>${linkWrap(hee(it.text), it.link?.url)}</li>`).join("")}</ul>` : "";
        }
        case "icon-box":
        case "image-box": {
          const parts: string[] = [];
          const img = imgMeta(s.image);
          if (img.url) parts.push(`<p>${linkWrap(`<img class="wp-block-image-box" src="${hee(img.url)}" alt="${hee(img.alt)}">`, s.link?.url)}</p>`);
          const tag = /^h[1-6]$/.test(s.title_size) ? s.title_size : "h3";
          if (s.title_text) parts.push(`<${tag}>${linkWrap(hee(s.title_text), s.link?.url)}</${tag}>`);
          if (s.description_text) parts.push(`<p>${s.description_text}</p>`);
          return parts.length ? `<div class="has-text-align-center">${parts.join("\n")}</div>` : "";
        }
        case "image-gallery":
        case "image-carousel": {
          const list = Array.isArray(s.wp_gallery) ? s.wp_gallery : Array.isArray(s.carousel) ? s.carousel : [];
          const thumbnail = (s.thumbnail_size || "thumbnail") === "thumbnail";
          const figs = list.map(imgMeta).filter((img: AttachmentInfo) => img.url)
            .map((img: AttachmentInfo) => attFigure(img, { thumbnail }));
          return figs.length ? `<figure class="wp-block-gallery has-nested-images">${figs.join("")}</figure>` : "";
        }
        case "testimonial": {
          const parts: string[] = [];
          if (s.testimonial_content) parts.push(`<p>${s.testimonial_content}</p>`);
          const who = [s.testimonial_name, s.testimonial_job].filter(Boolean).map((v) => hee(v)).join(" — ");
          const img = imgMeta(s.testimonial_image);
          if (img.url || who) parts.push(`<p>${img.url ? `<img class="wp-block-avatar" src="${hee(img.url)}" alt="${hee(img.alt)}"> ` : ""}${who ? `<strong>${who}</strong>` : ""}</p>`);
          return parts.length ? `<blockquote class="has-text-align-center">${parts.join("\n")}</blockquote>` : "";
        }
        case "alert": {
          const parts = [s.alert_title ? `<p><strong>${hee(s.alert_title)}</strong></p>` : "", s.alert_description ? `<p>${s.alert_description}</p>` : ""].filter(Boolean);
          return parts.length ? `<blockquote>${parts.join("\n")}</blockquote>` : "";
        }
        case "counter": {
          const val = `${s.prefix ?? ""}${s.ending_number ?? ""}${s.suffix ?? ""}`;
          return val || s.title ? `<p><strong>${hee(val)}</strong>${s.title ? ` ${hee(s.title)}` : ""}</p>` : "";
        }
        case "progress": {
          const pct = s.percent?.size ?? s.percent;
          return s.title || pct ? `<p><strong>${hee(s.title)}</strong>${pct != null ? ` (${hee(pct)}%)` : ""}</p>` : "";
        }
        case "social-icons": {
          const items = (Array.isArray(s.social_icon_list) ? s.social_icon_list : []).filter((it: any) => it?.link?.url);
          return items.length ? `<ul>${items.map((it: any) => `<li><a href="${hee(it.link.url)}">${hee(it.link.url)}</a></li>`).join("")}</ul>` : "";
        }
        case "menu-anchor":
        case "spacer": return "";
        default:
          if (type && skipped) skipped.add(type);
          return "";
      }
    }
    const children = Array.isArray(el.elements) ? el.elements : [];
    const rendered = children.map(renderEl).filter(Boolean);
    if (!rendered.length) return "";
    // Preserve multi-column sections / horizontal containers as responsive columns unless a column contains a split-triggering shortcode/embed
    const isRow = (el.elType === "section" && children.every((c: any) => c?.elType === "column"))
      || (el.elType === "container" && el.settings?.flex_direction === "row" && children.every((c: any) => c?.elType === "container"));
    if (isRow && rendered.length > 1 && !rendered.some((chunk: string) => /\[contact-form-7\b|\[embed\b/i.test(chunk))) {
      return `<div class="wp-block-columns">${rendered.map((chunk: string) => `<div class="wp-block-column">${chunk}</div>`).join("\n")}</div>`;
    }
    return rendered.join("\n");
  };
  return Array.isArray(tree) ? tree.map(renderEl).filter(Boolean).join("\n") : fallback;
}

function* itemsOf(xml: string) {
  let pos = xml.indexOf("<item>");
  if (pos < 0) {
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) yield m[1];
    return;
  }
  while (pos >= 0) {
    const start = pos + 6;
    const end = xml.indexOf("</item>", start);
    if (end < 0) break;
    yield xml.slice(start, end);
    pos = xml.indexOf("<item>", end + 7);
  }
}

/** Menu entries (`nav_menu_item`): page/post references with nesting, plus any unsupported items (`custom`, `taxonomy`) reported separately. */
function parseWxrMenu(xml: string) {
  const items: { id: number; order: number; objectId: number; menuParent: number }[] = [];
  const skipped: { title: string; type: string; tax: string; id: number }[] = [];
  for (const block of itemsOf(xml)) {
    if (tagValue(block, "wp:post_type") !== "nav_menu_item") continue;
    if (tagValue(block, "wp:status") !== "publish" || tagValue(block, "wp:post_password")) continue;
    const meta = postMeta(block);
    const kind = meta._menu_item_type || "unknown";
    if (kind !== "post_type") {
      skipped.push({ title: tagValue(block, "title") || meta._menu_item_url, type: kind,
        tax: meta._menu_item_object === "post_tag" ? "tag" : meta._menu_item_object, id: Number(meta._menu_item_object_id) });
      continue;
    }
    items.push({
      id: Number(tagValue(block, "wp:post_id")) || 0,
      order: Number(tagValue(block, "wp:menu_order")) || 0,
      objectId: Number(meta._menu_item_object_id) || 0,
      menuParent: Number(meta._menu_item_menu_item_parent) || 0,
    });
  }
  items.sort((a, b) => a.order - b.order);
  return { items, skipped };
}

type FormField = { name: string; type: string; required: boolean; label: string; options: string[]; autocomplete: string };

/** A Contact Form 7 template (`[text* your-name autocomplete:name]` …) as the fields of cms.cont.form.fields:
 *  the label is the text in front of a tag, choices are its quoted values. */
export function cf7Fields(template: string): { fields: FormField[]; submit: string } {
  const types: Record<string, string> = { text: "text", email: "email", url: "url", tel: "tel", number: "number", date: "date", textarea: "textarea", select: "select", radio: "radio", checkbox: "checkbox", acceptance: "checkbox", file: "file" };
  const fields: FormField[] = [];
  let submit = "", last = 0;
  const strip = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  for (const m of template.matchAll(/\[(\w+)(\*?)(?=\s|\])([^\[\]]*)\]([^[]*\[\/\1\])?/g)) {
    const [whole, tag, star, attributes, enclosed] = m;
    const [, rawName, rest] = attributes.match(/^(?:\s+([\w-]+))?([\s\S]*)$/)!;
    const before = template.slice(last, m.index);
    last = m.index + whole.length;
    if (tag === "submit") { submit = rest.match(/"([^"]*)"/)?.[1] ?? rawName ?? ""; continue; }
    const type = types[tag];
    if (!type || !rawName) continue;
    const options = [...rest.matchAll(/"([^"]*)"/g)].map((o) => o[1]);
    fields.push({
      // "your-name" → "name": shorter, and clear of the form's honeypot field (your_name)
      name: rawName.replace(/^your-/, "").replace(/\W/g, "_"),
      // several checkboxes are one choice in qino: a select
      type: tag === "checkbox" && options.length > 1 ? "select" : type,
      required: !!star || tag === "acceptance",
      label: strip(enclosed ? enclosed.slice(0, -`[/${tag}]`.length) : before) || rawName,
      options,
      autocomplete: rest.match(/autocomplete:(\S+)/)?.[1] ?? "",
    });
  }
  return { fields, submit };
}

/** Safe percent-decoding for URL paths and slugs (matches Qino's decoded `appPath`). */
function decodePath(s: string): string {
  try { return s.includes("%") ? decodeURIComponent(s) : s; }
  catch { return s; }
}

/** Extract attachment items (`<wp:post_type>attachment</wp:post_type>`) from WXR XML. */
function parseWxrAttachments(xml: string, protectedIds: Set<number>, protectedMedia: Set<number>) {
  const out = new Map<number, { url: string; file: string; title: string; alt: string; caption: string; description: string; lang: string }>();
  for (const block of itemsOf(xml)) {
    if (tagValue(block, "wp:post_type") !== "attachment") continue;
    const url = tagValue(block, "wp:attachment_url");
    const id = Number(tagValue(block, "wp:post_id")) || 0;
    const parent = Number(tagValue(block, "wp:post_parent"));
    const status = tagValue(block, "wp:status");
    if (protectedIds.has(id) || (status === "inherit" && protectedIds.has(parent))) {
      protectedMedia.add(id);
      continue;
    }
    if (!id || !/^https?:\/\//i.test(url) || !URL.canParse(url)) continue;
    const meta = postMeta(block);
    const lang = block.match(/<category\s+domain="language"\s+nicename="([^"]+)"/i)?.[1] ?? "";
    out.set(id, {
      url, file: meta._wp_attached_file ?? "", title: tagValue(block, "title"), alt: meta._wp_attachment_image_alt ?? "",
      caption: tagValue(block, "excerpt:encoded"), description: tagValue(block, "content:encoded"), lang,
    });
  }
  return out;
}

function parseWxrAuthors(xml: string): Map<string, { id: number; name: string }> {
  const out = new Map<string, { id: number; name: string }>();
  for (const [, b] of xml.matchAll(/<wp:author>([\s\S]*?)<\/wp:author>/gi)) {
    const login = tagValue(b, "wp:author_login");
    if (!login) continue;
    const name = tagValue(b, "wp:author_display_name")
      || [tagValue(b, "wp:author_first_name"), tagValue(b, "wp:author_last_name")].filter(Boolean).join(" ")
      || login;
    out.set(login, { id: Number(tagValue(b, "wp:author_id")) || 0, name });
  }
  return out;
}

/** Parse a WordPress WXR XML export into structured post/page items (including terms, sticky flag, and threaded comments). */
export function parseWxr(xml: string, types = new Set(["post", "page"]), attachments?: Map<number, AttachmentInfo>, protectedMedia?: Set<number>, menuPages?: Set<number>): WxrItem[] {
  const items: WxrItem[] = [];
  for (const block of itemsOf(xml)) {
    const type = tagValue(block, "wp:post_type") || "post";
    if (!types.has(type) && !menuPages?.has(Number(tagValue(block, "wp:post_id")))) continue;
    const status = tagValue(block, "wp:status") || "draft";
    if (status === "trash" || status === "auto-draft") continue;

    const terms: WxrItem["terms"] = [];
    const visibility: string[] = [];
    let lang = "", translations = "";
    for (const [, domain, slug, name] of block.matchAll(/<category\s+domain="([^"]+)"\s+nicename="([^"]+)"[^>]*>([\s\S]*?)<\/category>/gi)) {
      if (domain === "language") lang = slug;
      if (domain === "post_translations") translations = slug;
      if (domain === "product_visibility") visibility.push(slug);
      if (BOOKKEEPING.has(domain)) continue;
      terms.push({ taxonomy: domain === "post_tag" ? "tag" : domain, slug, name: unhee(stripCdata(name.trim()).trim()) });
    }

    const comments: WxrComment[] = [];
    for (const [, cb] of block.matchAll(/<wp:comment>([\s\S]*?)<\/wp:comment>/gi)) {
      const cType = tagValue(cb, "wp:comment_type") || "comment";
      if (cType !== "comment" && cType !== "review") continue; // skip pingbacks/trackbacks
      const body = tagValue(cb, "wp:comment_content");
      if (!body) continue;
      const cDate = parseTime(tagValue(cb, "wp:comment_date_gmt"), tagValue(cb, "wp:comment_date"));
      let rating = 5;
      for (const [, cmBlock] of cb.matchAll(/<wp:commentmeta>([\s\S]*?)<\/wp:commentmeta>/gi)) {
        if (tagValue(cmBlock, "wp:meta_key") === "rating") rating = Math.min(5, Math.max(1, Math.round(Number(tagValue(cmBlock, "wp:meta_value")) || 5)));
      }
      comments.push({
        origId: Number(tagValue(cb, "wp:comment_id")) || 0,
        origParent: Number(tagValue(cb, "wp:comment_parent")) || 0,
        author: tagValue(cb, "wp:comment_author") || "Guest",
        email: tagValue(cb, "wp:comment_author_email"),
        body,
        approved: tagValue(cb, "wp:comment_approved") === "1",
        created: Number.isFinite(cDate) ? Math.floor(cDate / 1000) : unixTime(),
        type: cType,
        rating,
      });
    }

    const parsedDate = parseTime(tagValue(block, "wp:post_date_gmt"), tagValue(block, "pubDate"));
    const oldSlugs: string[] = [];
    const meta = postMeta(block, oldSlugs);
    const skipped = new Set<string>();
    // a page built with Elementor keeps its layout in postmeta, post_content is only a fallback
    const rawContent = meta._elementor_edit_mode === "builder" && meta._elementor_data
      ? elementorHtml(meta._elementor_data, { attachments, skipped, protectedMedia, fallback: tagValue(block, "content:encoded") })
      : tagValue(block, "content:encoded");
    items.push({
      origId: Number(tagValue(block, "wp:post_id")) || 0,
      origParent: Number(tagValue(block, "wp:post_parent")) || 0,
      title: tagValue(block, "title") || "Untitled",
      slug: tagValue(block, "wp:post_name"),
      oldSlugs,
      link: tagValue(block, "link"),
      type,
      status,
      sticky: tagValue(block, "wp:is_sticky") === "1",
      password: tagValue(block, "wp:post_password"),
      thumbnailId: Number(meta._thumbnail_id) || 0,
      meta,
      rawContent,
      content: cleanGutenbergHtml(rawContent),
      excerpt: tagValue(block, "excerpt:encoded"),
      pubDate: Number.isFinite(parsedDate) ? Math.floor(parsedDate / 1000) : 0,
      author: tagValue(block, "dc:creator"),
      terms,
      visibility,
      comments,
      commentsOpen: tagValue(block, "wp:comment_status") === "open",
      lang,
      translations,
      skippedWidgets: [...skipped],
    });
  }
  return items;
}

const FORM_REF = /\[contact-form-7\s[^\[\]]*?id="([^"\[\]]+)"[^\[\]]*\]/g;
const BLOCK_REF = /<!--\s*wp:block\s+\{[^}]*"ref"\s*:\s*(\d+)[^}]*\}\s*\/-->/g;

const INTERNAL_POST_TYPES = new Set([
  "attachment", "nav_menu_item", "revision", "wpcf7_contact_form", "wp_block",
  "custom_css", "customize_changeset", "oembed_cache", "user_request", "wp_navigation",
  "wp_template", "wp_template_part", "wp_global_styles", "wp_font_family", "wp_font_face",
  "acf-field-group", "acf-field", "acf-post-type", "acf-taxonomy", "acf-ui-options-page",
  "elementor_library", "shop_order", "shop_coupon", "scheduled-action",
]);

async function lock(node: Node) {
  if (node.vs.module === "cms.cont.shop.product") {
    const owner = await node.page();
    const shop = await (await node.cms.nodeByModule("cms.cont.shop.category"))?.page();
    if (shop && Number(owner.vs.basis) === shop.id) await lock(owner);
  }
  if (node.vs.access !== 0 || node.vs.visible) await node.set({ access: 0, visible: false });
}

function* batches<T>(items: T[], size = 50) {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

async function runBatch(app: App, fn: () => Promise<void>) {
  try { await app.db.transaction(fn); }
  catch (e) { cms(app).clearCache(); throw e; }
}

/** Import parsed WXR items under `parentPageId` in the given language. */
export async function importWxr(
  app: App,
  xml: string,
  { parentPageId = 1, lang, downloadMedia = false, uploadsDir, replaceSite = false, layout = "", siteUrl, fetchDesign = fetchDesignFromUrl, confirmProductLocks, productCategoryBase = "", userMapping = {} }: {
    parentPageId?: number; lang?: string; downloadMedia?: boolean; uploadsDir?: string; replaceSite?: boolean; layout?: string; productCategoryBase?: string; userMapping?: Record<string, string>;
    siteUrl?: string; fetchDesign?: typeof fetchDesignFromUrl;
    /** Interactive imports pass an empty string first, then the reviewed product IDs. */
    confirmProductLocks?: string;
  } = {},
): Promise<{
  imported: number; products: number; comments: number; terms: number; media: number;
  pageIds: number[]; missingPages: number[]; missingMedia: number[]; missingUsers: number[];
  unknownShortcodes: { pageId: number; title: string; shortcodes: string[] }[];
  skippedWidgets: { pageId: number; title: string; widgets: string[] }[];
  skippedPostTypes: { type: string; count: number }[];
  skippedMenuItems: { title: string; type: string }[];
  lockedPages: { pageId: number; title: string }[];
  accessConflicts: { pageId: number; title: string; reason: string }[];
  unrewrittenMedia: { pageId: number; title: string; urls: string[] }[];
  untranslatedMedia: { pageId: number; title: string; lang: string; attachments: number[] }[];
  unconfiguredLangs: string[];
  customTaxClasses: string[];
  warnings: string[];
  confirmProductLocks?: string;
}> {
  const t = app.t.in("wp.import");
  const warnings: string[] = [];
  const acf = app.modules.get("wp.acf");
  const defs = acf ? await definitions(app) : [];
  const groups = expand(defs);
  const users = new Map<number, number>();
  const mapping = Object.entries(userMapping).filter(([id, name]) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && name.trim());
  if (mapping.length) {
    const logins = [...new Set(mapping.map(([, name]) => name.trim()))];
    const rows = await app.db.query`SELECT id, username FROM usr WHERE active = ${true} AND ${sql.in("username", logins)}`;
    const byName = new Map(rows.map(row => [String(row.username), Number(row.id)]));
    for (const [id, name] of mapping) {
      const target = byName.get(name.trim());
      if (target) users.set(Number(id), target);
    }
  }
  const types = new Set(["post", "page"]);
  for (const def of defs) {
    if (def.active === false) continue;
    if (def.post_type) types.add(String(def.post_type));
    for (const and of def.location ?? []) {
      for (const rule of and) if (rule.param === "post_type" && rule.operator === "==" && rule.value) types.add(String(rule.value));
    }
  }
  // WooCommerce products, where the site has a shop
  const shop = !!app.modules.get("cms.cont.shop.product");
  if (shop) types.add("product").add("product_variation");
  const isProduct = (item: WxrItem) => item.type === "product" || item.type === "product_variation";
  const accessConflicts: { pageId: number; title: string; reason: string }[] = [];
  const report = (pageId: number, title: string, reason: string) => accessConflicts.push({ pageId, title, reason });
  const authors = parseWxrAuthors(xml);
  const blocks = new Map<number, { assigned: typeof groups; data: Record<string, unknown> }>();
  const savedBlocks = new Map<string, number>();
  const cm = cms(app);
  let parent = await cm.node(parentPageId);
  const chosenLayout = layout && layout.startsWith("cms.layout.") && app.modules.linked(layout) ? layout : "";
  const targetLang = lang || app.languages.def;
  const hasComments = !!app.modules.get("wp.comments");
  const hasPassword = !!app.modules.get("wp.password");
  // Contact Form 7 templates, by id and by hash (the shortcode names either)
  const forms = new Map<string, { id: number; template: string }>();
  // Synced reusable blocks (`wp_block`), by original post id
  const reusables = new Map<number, Pick<WxrItem, "slug" | "title" | "rawContent" | "status" | "password">>();
  const protectedIds = new Set<number>();
  const translations = new Map<string, number[]>();
  const protectedMedia = new Set<number>();
  // the WordPress site title and tagline, unless the site has them already
  const channel = xml.split("<item>", 1)[0];
  const siteName = tagValue(channel, "title");
  const siteDesc = tagValue(channel, "description");
  const base = tagValue(channel, "link").replace(/\/*$/, "/");
  const isBaseHttp = base.startsWith("http://") || base.startsWith("https://");
  const baseNoSlash = isBaseHttp ? base.slice(0, -1) : "";

  // Resume / idempotency map: skip already-imported items if a previous run with the same WXR aborted mid-way.
  const importSource = (isBaseHttp ? base : siteName || "default").slice(0, 255);
  // Variants have no independent access flag. Keep their actual owner even for partial exports.
  const prev: Record<string, Map<number, number>> = { blog: new Map(), media: new Map(), block: new Map(), page: new Map(), product: new Map(), variation: new Map() };
  const { media: prevMedia, block: prevBlock, page: prevPage, product: prevProduct, variation: prevVariation } = prev;
  // what was deleted since, or lies in the trash, is imported again
  const trashId = (await cm.nodeByPath(["system", "trash"]))?.id ?? 0;
  const prevRows = await app.db.query`WITH RECURSIVE trashed(id) AS (
      SELECT id FROM page WHERE basis = ${trashId} AND basis != 0
      UNION ALL SELECT p.id FROM page p JOIN trashed t ON p.basis = t.id
    )
    SELECT m.kind, m.orig_id, m.target_id, m.pending, m.password, m.fields, p.access, p.online_start, f.access AS file_access FROM wp_import_map m
    LEFT JOIN page p ON p.id = m.target_id LEFT JOIN file f ON f.id = m.target_id WHERE m.source = ${importSource} AND (
      m.kind = ${"media"} AND f.id IS NOT NULL
      OR (m.kind IN (${"blog"}, ${"page"}, ${"product"}, ${"block"}) OR m.kind LIKE ${"copy:%"} OR m.kind LIKE ${"acf:%"}) AND p.id IS NOT NULL AND m.target_id NOT IN (SELECT id FROM trashed))
    ${shop ? sql`UNION ALL SELECT m.kind, m.orig_id, v.product_id, m.pending, m.password, m.fields, p.access, p.online_start, NULL FROM wp_import_map m
      JOIN shop_variant v ON v.id = m.target_id JOIN page p ON p.id = v.product_id
      WHERE m.source = ${importSource} AND m.kind = ${"variation"} AND v.product_id NOT IN (SELECT id FROM trashed)` : sql``}`;
  // The key (source, kind, orig_id) needs one kind per destination for one-to-many copies.
  const copies = new Map<number, number[]>(), openCopies = new Set<number>();
  const protectedPages = hasPassword ? await protectedPageVersions(app) : new Map<number, string>();
  const now = unixTime();
  const isRowProtected = (r: Record<string, unknown>, target: number) => r.access === 0 || Number(r.online_start) > now || protectedPages.has(target);
  const fieldHashes = new Map<number, Record<string, string>>();
  const pending = new Set<number>(), hadPassword = new Set<number>();
  for (const r of prevRows) {
    const id = Number(r.orig_id), target = Number(r.target_id), kind = String(r.kind);
    if (kind.startsWith("acf:")) savedBlocks.set(id + ":" + kind, target);
    else if (kind.startsWith("copy:")) {
      copies.getOrInsertComputed(id, () => []).push(target);
      if (!isRowProtected(r, target)) openCopies.add(id);
    } else {
      prev[kind]?.set(id, target);
      if (kind === "blog") continue;
      if (r.fields) fieldHashes.set(id, JSON.parse(String(r.fields)));
      if (r.pending) pending.add(target);
      if (r.password) hadPassword.add(target);
      if (kind === "media" ? !Number(r.file_access) : isRowProtected(r, target)) protectedIds.add(id);
    }
  }
  for (const id of copies.keys()) if (!openCopies.has(id)) protectedIds.add(id);
  // Read the old owner, even for a partial export or a variation with a changed parent.
  // No layout, identity, media or access changes before the operator confirms.
  if (prevVariation.size && (confirmProductLocks !== undefined || siteUrl)) {
    const locks = new Map<number, string>();
    for (const block of itemsOf(xml)) {
      const id = Number(tagValue(block, "wp:post_id"));
      const owner = prevVariation.get(id);
      if (!owner || protectedIds.has(id) || (tagValue(block, "wp:status") === "publish" && !tagValue(block, "wp:post_password"))) continue;
      locks.set(owner, tagValue(block, "title") || String(id));
    }
    const confirmation = [...locks.keys()].join(",");
    if (confirmation && confirmation !== confirmProductLocks) {
      for (const [owner, variation] of locks) {
        const product = String(await (await cm.node(owner)).title(targetLang) || "#" + owner);
        warnings.push(await t`The variation “${variation}” is no longer public. Continuing will hide the entire product “${product}” and all its variations from the shop. Importing an older file will not restore it.`);
      }
      return {
        warnings, confirmProductLocks: confirmation, imported: 0, products: 0, comments: 0, terms: 0, media: 0, pageIds: [],
        missingPages: [], missingMedia: [], missingUsers: [], unknownShortcodes: [], skippedWidgets: [], skippedPostTypes: [],
        skippedMenuItems: [], lockedPages: [], accessConflicts, unrewrittenMedia: [], untranslatedMedia: [], unconfiguredLangs: [], customTaxClasses: [],
      };
    }
  }
  const fullSite = replaceSite && parent.id === 1;
  if (chosenLayout && fullSite && parent.vs.module !== chosenLayout) await parent.set("module", chosenLayout);
  if (app.modules.get("identity")) {
    if (siteName && !await app.settings.identity.name) await app.settings.identity.name(siteName);
    if (siteDesc && !await app.settings.identity.description) await app.settings.identity.description(siteDesc);
  }
  const design = siteUrl && fullSite && chosenLayout === "cms.layout.wp.1"
    ? await fetchDesign(siteUrl).catch(() => undefined) : undefined;
  if (siteUrl && !design) warnings.push(await t`The old home page could not be used. Check its address and import the design in the Customizer.`);
  const { items: rawMenu, skipped } = parseWxrMenu(xml);
  const menuIds = new Set(rawMenu.map(entry => entry.objectId));
  const menuPages = new Set<number>();
  const skippedTitles = new Map<string, string[]>();
  const prevProtected = new Set(protectedIds);
  const remember = (kind: string, origId: number, targetId: number, password = false) => {
    if (kind === "copy") kind += ":" + targetId;
    return origId ? app.db.table("wp_import_map").ensure({
      source: importSource, kind, orig_id: origId, target_id: targetId, password, pending: kind === "page", fields: "",
    }) : Promise.resolve();
  };

  const hasForm = !!app.modules.get("cms.cont.form");
  const hasReusable = !!app.modules.get("cms.cont.wp.reusable");
  const unmapped = new Map<string, Promise<boolean>>();
  const hasUnmapped = (pt: string) => unmapped.getOrInsertComputed(pt, async () => {
    if (pt === "wpcf7_contact_form" && prevPage.size) return !!await app.db.one`SELECT 1 FROM page p WHERE p.module = ${"cms.cont.form"} AND (p.access IS NULL OR p.access != 0) AND NOT EXISTS (SELECT 1 FROM wp_import_map m WHERE m.source = ${importSource} AND m.kind LIKE ${"copy:%"} AND m.target_id = p.id) LIMIT 1`;
    if (pt === "wp_block" && prevPage.size) {
      if (!hasReusable) return !copies.size;
      const lib = await cm.nodeByPath(["system", "reusable"]);
      const mapped = new Set(prevBlock.values());
      return !!lib && [...(await lib.children({ type: "p" })).values()].some(c => c.vs.access !== 0 && !mapped.has(c.id));
    }
    return pt === "product_variation" && shop && prevProduct.size > 0 && !!await app.db.one`SELECT 1 FROM shop_variant v JOIN page p ON p.id = v.product_id WHERE (p.access IS NULL OR p.access != 0) AND NOT EXISTS (SELECT 1 FROM wp_import_map m WHERE m.source = ${importSource} AND m.kind = ${"variation"} AND m.target_id = v.id) LIMIT 1`;
  });
  const targetOf = (id: number, includePage = false) =>
    prevProduct.get(id) ?? prevVariation.get(id) ?? prevBlock.get(id) ?? (includePage ? prevPage.get(id) : undefined);
  for (const block of itemsOf(xml)) {
    const pt = tagValue(block, "wp:post_type") || "post", id = Number(tagValue(block, "wp:post_id"));
    const status = tagValue(block, "wp:status"), password = tagValue(block, "wp:post_password");
    const itemPublished = !password && (status === "publish" || (pt === "attachment" && status === "inherit"));
    const wasProtected = prevProtected.has(id), published = !wasProtected && itemPublished;
    const group = block.match(/<category\s+domain="post_translations"\s+nicename="([^"]+)"/i)?.[1];
    if (group) translations.getOrInsertComputed(group, () => []).push(id);
    if (id && !published) {
      protectedIds.add(id);
      const title = tagValue(block, "title");
      const target = targetOf(id, !types.has(pt) || status === "trash" || status === "auto-draft");
      const targets = [...(copies.get(id) ?? []), ...(target ? [target] : [])];
      if (!targets.length && (pt === "wpcf7_contact_form" || pt === "wp_block" || pt === "nav_menu_item" || (shop && pt === "product_variation"))) {
        const missingMap = await hasUnmapped(pt);
        if (missingMap || pt !== "wp_block") report(0, title || String(id), `protected ${pt} ${missingMap ? "could not be locked (missing import map)" : "skipped"}`);
      }
      for (const dest of targets) {
        const node = await cm.node(dest);
        if (dest !== target && password && status === "publish" && protectedPages.has(dest)) {
          const hash = await app.db.one`SELECT password_hash FROM wp_page_password WHERE page_id = ${dest}`;
          if (hash && await pwVerify(password, String(hash))) continue;
        }
        await lock(node);
        const owner = node.vs.module === "cms.cont.form" ? await node.page() : node;
        report(dest, String(await owner.title(targetLang) || title), pt === "product_variation"
          ? await t`The entire product is hidden because a variation is no longer public.` : "protected " + pt + " locked");
      }
    }
    if (hasForm && pt === "wpcf7_contact_form" && published && id) {
      const meta = postMeta(block);
      const form = { id, template: meta._form || tagValue(block, "content:encoded") };
      forms.set(String(id), form);
      if (meta._hash) forms.set(meta._hash, form);
    } else if (pt === "wp_block") {
      if (id) reusables.set(id, {
        status: wasProtected && itemPublished ? "private" : status, password,
        slug: cleanSlug(tagValue(block, "wp:post_name") || `block-${id}`) || "block",
        title: tagValue(block, "title"), rawContent: tagValue(block, "content:encoded"),
      });
    } else if (pt && !types.has(pt) && !INTERNAL_POST_TYPES.has(pt)) {
      if (status === "trash" || status === "auto-draft") continue;
      // A permalink alone is not evidence that a custom type is public. Match individual menu destinations only.
      const link = tagValue(block, "link");
      if (published && id && menuIds.has(id) && isBaseHttp && link.startsWith(base) && link !== base && design?.menuLinks?.has(link) &&
        pt !== "product" && pt !== "product_variation" && tagValue(block, "content:encoded")) {
        menuPages.add(id);
      } else {
        skippedTitles.getOrInsertComputed(pt, () => []).push(tagValue(block, "title") || "#" + id);
      }
    }
  }
  for (const ids of translations.values()) if (ids.some(id => protectedIds.has(id))) for (const id of ids) {
    if (protectedIds.has(id)) continue;
    protectedIds.add(id);
    const src = reusables.get(id);
    if (src && src.status === "publish" && !src.password) src.status = "private";
    for (const [k, f] of forms) if (f.id === id) forms.delete(k);
    for (const dest of [...(copies.get(id) ?? []), targetOf(id)]) if (dest) await lock(await cm.node(dest));
  }
  const attachments = parseWxrAttachments(xml, protectedIds, protectedMedia);
  for (const id of menuPages) if (protectedIds.has(id)) menuPages.delete(id);
  const all = parseWxr(xml, types, attachments, protectedMedia, menuPages);
  const items = all.filter((item) => !isProduct(item));
  for (const [type, titles] of skippedTitles) {
    const pages = titles.join(", ");
    warnings.push(await t`Missing pages (${type}) — ${pages}. The export does not say who may read these entries. Check the old pages and add the public ones as pages in Qino.`);
  }
  const hasFields = (item: WxrItem) => Object.values(item.meta).some(value => value.startsWith("field_"));
  const missingFields = items.filter(item => hasFields(item) && !groups.some(group => matches(group.location, { post_type: item.type })));
  if (missingFields.length) {
    const pages = missingFields.map(item => item.title).join(", ");
    warnings.push(await t`Extra fields are missing on ${pages}. Export the field groups in WordPress under ACF → Tools, then import them in Qino under Custom Fields and run this import again.`);
  }
  for (const id of protectedMedia) {
    const fileId = prevMedia.get(id);
    if (fileId) {
      await (await app.dbFiles.file(fileId)).access(false);
      // A readable page_file link grants access independently of the file flag.
      const owners = await app.db.col`SELECT page_id FROM page_file WHERE file_id = ${fileId}`;
      await app.db.exec`DELETE FROM page_file WHERE file_id = ${fileId}`;
      for (const owner of owners) {
        const page = await cm.node(Number(owner));
        page.clearFileCache();
        report(page.id, String(await page.title(targetLang) || await (await page.page()).title(targetLang)), "protected attachment unlinked");
      }
    }
    report(0, "Attachment " + id, fileId ? "protected file locked" : "protected file skipped");
  }
  // Fast bulk node creation: avoids Node.createChild's O(N^2) sibling re-sorting on large parents.
  const sortSeq = new Map<string, number>();
  const accessCache = new Map<number, { usr: Record<string, unknown>[]; grp: Record<string, unknown>[] }>();
  const dirtyParents = new Set<number>();
  const clearDirtyParents = async () => {
    for (const id of dirtyParents) {
      let cur = id;
      while (cur > 0) {
        const n = await cm.node(cur);
        const basis = Number(n.vs.basis ?? 0);
        cm.clearCache(cur);
        cur = basis;
      }
    }
    dirtyParents.clear();
  };
  const nextSort = async (basis: number, type: string) => {
    const key = `${basis}:${type}`;
    const last = sortSeq.get(key) ?? (Number(await app.db.one`SELECT max(sort) FROM page WHERE basis = ${basis} AND type = ${type}`) || 0);
    sortSeq.set(key, last + 1);
    return last + 1;
  };
  const createNode = async (owner: Node, fields: Record<string, unknown> = {}): Promise<Node> => {
    const type = String(fields.type ?? "p");
    const pageMod = type === "p" && chosenLayout && !fields.module ? { module: chosenLayout } : {};
    if (type === "p" && "childXML" in owner.settings) return owner.createChild({ ...pageMod, ...fields });
    dirtyParents.add(owner.id);
    const row: Record<string, unknown> = {
      basis: owner.id,
      online_start: unixTime(),
      access: owner.vs.access,
      module: owner.vs.module,
      type,
      searchable: owner.vs.searchable,
      visible: true,
      ...pageMod,
      ...fields,
      sort: await nextSort(owner.id, type),
    };
    if (row.settings && typeof row.settings === "object") row.settings = JSON.stringify(row.settings);
    const id = Number(await app.db.table("page").insert(row) ?? 0);
    const node = await cm.node(id);
    if (!id) return node;
    let acc = accessCache.get(owner.id);
    if (!acc) {
      acc = {
        usr: await app.db.query`SELECT * FROM page_access_usr WHERE page_id = ${owner.id}`,
        grp: await app.db.query`SELECT * FROM page_access_grp WHERE page_id = ${owner.id}`,
      };
      accessCache.set(owner.id, acc);
    }
    for (const r of acc.usr) await app.db.table("page_access_usr").insert({ ...r, page_id: String(node) });
    for (const r of acc.grp) await app.db.table("page_access_grp").insert({ ...r, page_id: String(node) });
    await node.urlsGen();
    return node;
  };
  const createContFast = (owner: Node, fields: Record<string, unknown> = {}) =>
    createNode(owner, { type: "c", module: "cms.cont.flexible", visible: "", online_start: null, access: null, ...fields });

  // Optional attachment import into Qino dbFiles (from local `uploadsDir` or remote `downloadMedia`).
  const urlRewrites = new Map<string, string>();
  const mediaByKey = new Map<string, { local: string; w: number; h: number }>();
  const mediaByLocal = new Map<string, { w: number; h: number }>();
  const logo = design?.logoUrl && stripWpSize(normMediaKey(design.logoUrl));
  let logoId = 0;
  const registerMedia = async (origUrl: string, stored: { id: number; url: () => Promise<string>; path: string; mime?: string }) => {
    const local = await stored.url();
    urlRewrites.set(origUrl, local);
    const dims = stored.mime?.startsWith("image/") ? await readImageSize(stored.path) : undefined;
    const entry = { local, w: dims?.w ?? 0, h: dims?.h ?? 0 };
    const key = normMediaKey(origUrl);
    if (key === logo && stored.mime?.startsWith("image/")) logoId = stored.id;
    mediaByKey.set(key, entry);
    if (entry.w && entry.h) mediaByLocal.set(local, { w: entry.w, h: entry.h });
  };
  const fileByOrigId = new Map<number, number>();
  let mediaCount = 0;
  const uploadsRoot = uploadsDir ? resolve(uploadsDir) : "";
  if (downloadMedia || uploadsRoot) {
    const hasWpMedia = !!app.modules.get("wp.media");
    // no transaction around downloads: with SQLite it would block the whole site meanwhile
    const inBatch = (fn: () => Promise<void>) => downloadMedia ? fn() : app.db.transaction(fn);
    for (const slice of batches([...attachments], 100)) {
      await inBatch(async () => {
        for (const [origId, att] of slice) {
          const existingFileId = prevMedia.get(origId);
          if (existingFileId) {
            const stored = await app.dbFiles.file(existingFileId);
            await registerMedia(att.url, stored);
            fileByOrigId.set(origId, existingFileId);
            continue;
          }
          let source = "";
          if (uploadsRoot && att.file) {
            const candidate = resolve(uploadsRoot, att.file);
            if (candidate.startsWith(uploadsRoot + sep)) source = candidate;
          }
          if (!source && downloadMedia) source = new URL(att.url).href;
          if (!source) continue;
          const stored = await app.dbFiles.add();
          try {
            await stored.replaceBy(source);
            if (!stored.vs?.size) throw new Error("Empty attachment");
          } catch {
            await stored.remove();
            continue;
          }
          await stored.setVs({ access: 1 });
          if (hasWpMedia) {
            await upsertFileMeta(app, stored.id, {
              title: att.title.slice(0, 200), alt: att.alt.slice(0, 300), caption: att.caption, description: att.description,
            });
          }
          await remember("media", origId, stored.id);
          await registerMedia(att.url, stored);
          fileByOrigId.set(origId, stored.id);
          mediaCount++;
        }
      });
    }
  }

  if (design) {
    await applyDesign(app, design);
    if (design.narrowPosts && items.some(item => item.type === "post" && !prevPage.has(item.origId))) {
      warnings.push(await t`Posts — the home page does not show individual layouts. Check the width and sidebar on one post. The default is narrow without a sidebar.`);
    }
    if (logoId) await app.db.table("identity_file").ensure({ name: "logo", file_id: logoId });
    else if (logo) warnings.push(await t`Home page — the logo is missing. Choose the logo under Site Identity.`);
    if (design.widgets?.length && (!design.sidebar || design.sidebar === "none")) {
      warnings.push(await t`Home page — the sidebar position is unclear. Choose left or right in the Customizer and check the contents.`);
    } else if (design.widgets?.length) {
      const sidebar = await (await cm.layoutPage(chosenLayout)).cont("sidebar", "cms.cont.flexible");
      const empty = !(await sidebar.conts()).length;
      for (const { title, text, kind } of design.widgets) {
        const label = title || kind;
        if (text && empty) {
          const cont = await sidebar.createCont({ module: "cms.cont.text" });
          await cont.text("main", targetLang, (title ? "<h2>" + hee(title) + "</h2>" : "") + "<p>" + hee(text).replaceAll("\n", "<br>") + "</p>");
        } else if (text) {
          warnings.push(await t`Home page sidebar — already contains content. Check “${label}” there.`);
        } else if (kind === "search") {
          warnings.push(await t`Home page sidebar — “${label}” is missing. Add a search box.`);
        } else if (kind === "recent_entries" || kind === "categories") {
          warnings.push(await t`Home page sidebar — “${label}” cannot update automatically. Add a link to the blog.`);
        } else warnings.push(await t`Home page sidebar — “${label}” is missing. Add its content as text.`);
      }
    }
  }

  // Order parent items before their children so nested WordPress page trees survive import.
  let remaining = items;
  const ordered: WxrItem[] = [];
  const placed = new Set<number>([0]);
  while (remaining.length) {
    const next: WxrItem[] = [];
    for (const it of remaining) {
      if (!placed.has(it.origParent)) { next.push(it); continue; }
      ordered.push(it);
      if (it.origId) placed.add(it.origId);
    }
    if (next.length === remaining.length) { ordered.push(...remaining); break; }
    remaining = next;
  }

  const taxonomies = fieldTaxonomies(groups.flatMap(group => group.fields));
  const channelTaxonomies = new Set(["category", "tag", "product-cat", "product-tag", ...taxonomies]);
  const bySlug = new Map<string, number>();
  const terms = new Map<string, number>();
  const rawTerms: { id: number; tax: string; slug: string; parentSlug: string; name: string; description: string }[] = [];
  for (const [, kind, block] of channel.matchAll(/<wp:(category|tag|term)>([\s\S]*?)<\/wp:\1>/g)) {
    const id = Number(tagValue(block, "wp:term_id"));
    const tax = kind === "term" ? slugify(tagValue(block, "wp:term_taxonomy")) : kind;
    if (!channelTaxonomies.has(tax)) continue;
    const slug = tagValue(block, kind === "category" ? "wp:category_nicename" : "wp:" + kind + "_slug");
    if (!slug) continue;
    const parentSlug = tagValue(block, kind === "category" ? "wp:category_parent" : "wp:" + kind + "_parent");
    const name = unhee(tagValue(block, kind === "category" ? "wp:cat_name" : "wp:" + kind + "_name"));
    const description = unhee(tagValue(block, kind === "category" ? "wp:category_description" : "wp:" + kind + "_description"));
    rawTerms.push({ id, tax, slug, parentSlug, name, description });
  }
  const skippedMenuItems = skipped.map(({ title, type, tax, id }) => ({
    type, title: title || (type === "taxonomy" && rawTerms.find(t => t.tax === tax && t.id === id)?.name) || type,
  }));
  await app.db.transaction(async () => {
    let pendingTerms = rawTerms, orphaned = false;
    while (pendingTerms.length) {
      const next: typeof rawTerms = [];
      for (const term of pendingTerms) {
        const { tax, name, slug, description, parentSlug, id } = term;
        const parentId = parentSlug && !orphaned ? bySlug.get(tax + ":" + slugify(parentSlug)) : 0;
        if (parentId === undefined) { next.push(term); continue; }
        const termId = await ensureTerm(app, tax, name, { slug, description, parentId });
        bySlug.set(tax + ":" + slugify(slug), termId);
        if (id) terms.set(tax + ":" + id, termId);
      }
      orphaned = next.length === pendingTerms.length;
      pendingTerms = next;
    }
  });
  const linkTerm = async (pageId: number, { taxonomy, name, slug }: WxrItem["terms"][number]) => {
    const key = slugify(taxonomy) + ":" + slugify(slug);
    const id = bySlug.get(key) ?? await ensureTerm(app, taxonomy, name, { slug });
    bySlug.set(key, id);
    await assignTerm(app, pageId, id);
  };
  // old links keep working: the address WordPress published leads to the imported node, unless the site uses it
  const conflicts = new Set<string>();
  const savedBlog = prev.blog.get(1); // Only a full site import creates a blog home.
  const redirects = new Map<string, string>(), archives = new Map<string, string>();
  for (const row of await app.db.query`SELECT request, redirect, NULL AS kind FROM page_redirect
    ${savedBlog ? sql`UNION ALL SELECT request, redirect, kind FROM wp_import_redirect
      WHERE source = ${importSource} AND kind = ${"archive"}` : sql``}`) {
    if (!row.kind) redirects.set(row.request, row.redirect);
    else if (row.redirect.includes("?")) archives.set(row.request, row.redirect.slice(row.redirect.indexOf("?")));
  }
  const aliases = new Map<string, string>(), permalinks = new Map<string, string>();
  const keepLink = (item: WxrItem, node: Node) => {
    if (item.status !== "publish" || !isBaseHttp || !item.link.startsWith(base)) return;
    const request = decodePath(item.link.slice(base.length));
    if (!request || request.includes("?")) return;
    if (permalinks.has(request) && permalinks.get(request) !== String(node.id)) conflicts.add(request);
    else permalinks.set(request, String(node.id));
    if (!item.oldSlugs.length) return;
    // A current permalink always wins over a former slug, even later in the export.
    const parts = request.split("/");
    const index = parts.length - (request.endsWith("/") ? 2 : 1);
    if (!item.slug || parts[index] !== decodePath(item.slug)) return;
    for (const slug of item.oldSlugs) {
      if (!slug || /[/?#\\]/.test(slug) || slug === "." || slug === "..") continue;
      parts[index] = slug;
      aliases.set(parts.join("/"), String(node.id));
    }
  };
  // Generated addresses also take precedence over redirects in the CMS. Check both before committing the page.
  const checkUrls = async (page: Node, lang?: string, wanted?: string) => {
    for (const [language, row] of await page.urls()) {
      const slug = language === lang && wanted;
      let url = slug || row.url;
      if (slug && url !== row.url) {
        // an address the site uses already stays its own: the page keeps the generated one (unless it replaces its holder, below)
        const holder = Number(await app.db.one`SELECT page_id FROM page_url WHERE url = ${url} AND page_id <> ${page.id}`);
        if (holder) {
          taken.getOrInsertComputed(page, () => []).push({ lang, url, holder });
          url = row.url;
        }
      }
      if (redirects.has(url)) {
        conflicts.add(url);
        url = row.url;
        while (redirects.has(url) || await app.db.one`SELECT 1 FROM page_url WHERE url = ${url} AND page_id <> ${page.id}`) {
          url += "-" + language + page.id;
        }
      }
      if (url !== row.url) await page.urlSet(language, { url: "" });
      if (slug || url !== row.url) await page.urlSet(language, { url, custom: !!slug });
    }
  };
  const namePage = async (page: Node, lang: string, title: string, wanted?: string) => {
    await page.title(lang, title);
    await checkUrls(page, lang, wanted);
  };
  const hasMenu = items.some(item => menuIds.has(item.origId));
  const empty: WxrItem[] = [];
  let frontPage: { item?: WxrItem; page: Node } | undefined;
  // Polylang: a translation is the same page in another language, its texts the same blocks
  const translated = new Map<string, Node>();
  const contents = new Map<Node, { texts: Node[]; pageForms: Node[]; pageReusables: Node[] }>();
  const contentsOf = (page: Node) => contents.getOrInsertComputed(page, () => ({ texts: [], pageForms: [], pageReusables: [] }));
  const syncedReusables = new Set<number>();
  const pageLangs = new Map<Node, Set<string>>();
  const pageByOrigId = new Map<number, Node>();
  const pageOf = new Map<WxrItem, Node>();
  const taken = new Map<Node, { lang: string; url: string; holder: number }[]>();
  const pageIds = new Set<number>();
  const registerPage = (item: WxrItem, page: Node, lang: string) => {
    if (item.origId) pageByOrigId.set(item.origId, page);
    pageLangs.getOrInsertComputed(page, () => new Set()).add(lang);
    keepLink(item, page);
    if (!frontPage && item.type === "page" && item.status === "publish" && isBaseHttp && item.link.replace(/\/*$/, "/") === base) {
      frontPage = { item, page };
    }
  };
  const unknownShortcodes = new Map<string, { pageId: number; title: string; shortcodes: Set<string> }>();
  const skippedWidgets = new Map<number, { title: string; widgets: Set<string> }>();
  const lockedPages: { pageId: number; title: string }[] = [];
  const unrewrittenMedia = new Map<number, { title: string; urls: Set<string> }>();
  const untranslatedMedia = new Map<string, { pageId: number; title: string; lang: string; attachments: Set<number> }>();
  const attachmentLangs = new Map<number, string>();
  const trackAttachment = (pageId: number, title: string, lang: string) => (id: number, att: AttachmentInfo) => {
    if (!att.alt && !att.caption) return;
    const attLang = att.lang || attachmentLangs.get(id);
    if (!attLang) { attachmentLangs.set(id, lang); return; }
    if (attLang === lang) return;
    untranslatedMedia.getOrInsertComputed(`${pageId}:${lang}`, () => ({ pageId, title, lang, attachments: new Set() })).attachments.add(id);
  };
  const markShortcodes = (pageId: number, title: string, raw: string) => {
    const { html, shortcodes } = processShortcodes(raw);
    if (shortcodes.length) {
      const entry = unknownShortcodes.getOrInsertComputed(pageId + ":" + title, () => ({ pageId, title, shortcodes: new Set() }));
      for (const sc of shortcodes) entry.shortcodes.add(sc);
    }
    return html;
  };
  const isItemPublic = (it: WxrItem) => it.status === "publish" || (it.status === "future" && it.pubDate > now + 99);
  const groupItems = new Map<string, WxrItem[]>();
  for (const it of ordered) {
    if (it.translations && app.languages.all.includes(it.lang)) groupItems.getOrInsertComputed(it.translations, () => []).push(it);
  }
  const collectExisting = async (existing: Node) => {
    if (contents.has(existing)) return;
    const flex = await existing.cont("main", "cms.cont.flexible");
    const { texts, pageForms, pageReusables } = contentsOf(existing);
    const collectBlocks = async (container: Node) => {
      for (const child of (await container.conts()).values()) {
        if (child.vs.module === "cms.cont.text") texts.push(child);
        else if (child.vs.module === "cms.cont.form") pageForms.push(child);
        else if (child.vs.module === "cms.cont.wp.reusable") pageReusables.push(child);
        else await collectBlocks(child);
      }
    };
    await collectBlocks(flex);
  };
  const ambiguous = new Set<string>();
  for (const [group, members] of groupItems) {
    const targets = new Set(members.map(it => prevPage.get(it.origId)).filter(id => id !== undefined));
    if (targets.size > 1) {
      ambiguous.add(group);
      continue;
    }
    const [id] = targets;
    if (!id) continue;
    const existing = await cm.node(id);
    translated.set(group, existing);
    if (members.every(it => prevPage.has(it.origId))) continue;
    await collectExisting(existing);
  }
  const resolveProtection = (list: WxrItem[]) => {
    const start = list.reduce((time, it) => it.status === "future" ? Math.max(time, it.pubDate) : time, 0);
    const hasPrivate = list.some((it) => !isItemPublic(it));
    const hasPublicNoPw = list.some((it) => isItemPublic(it) && !it.password);
    const passwords = [...new Set(list.map((it) => it.password).filter(Boolean))];
    const multiPw = passwords.length > 1;
    const hasPw = passwords.length > 0;
    const lockedWithoutModule = hasPw && !hasPassword;
    const isPrivate = hasPrivate || multiPw || lockedWithoutModule;
    const conflict = multiPw
      ? "conflicting passwords across translations"
      : hasPrivate && (hasPublicNoPw || hasPw)
        ? "mixed public and private translations"
        : hasPw && hasPublicNoPw
          ? "mixed public and password-protected translations"
          : "";
    return { start, isPrivate, password: !multiPw && hasPw ? passwords[0] : "", lockedWithoutModule, conflict };
  };
  const canEmbed = (src: Pick<WxrItem, "status" | "password">, target: ReturnType<typeof resolveProtection>) =>
    target.isPrivate || (src.status === "publish" && src.password === target.password);
  const tightenProtection = async (page: Node, prot: ReturnType<typeof resolveProtection>, title: string) => {
    if (prot.conflict && !accessConflicts.some(c => c.pageId === page.id)) report(page.id, title, prot.conflict);
    if (prot.isPrivate) {
      await lock(page);
      if (prot.lockedWithoutModule && !lockedPages.some((p) => p.pageId === page.id)) lockedPages.push({ pageId: page.id, title });
      return;
    }
    if (prot.start > Number(page.vs.online_start)) await page.set("online_start", prot.start);
    // Never loosen an existing private page (`access === 0`) or clear an existing password on re-import.
    if (prot.password && hasPassword && page.vs.access !== 0 && !protectedPages.has(page.id) && !hadPassword.has(page.id)) {
      await setPagePassword(app, page.id, prot.password);
      hadPassword.add(page.id);
      if (prevPage.size) await app.db.exec`UPDATE wp_import_map SET password = ${true}
        WHERE source = ${importSource} AND kind = ${"page"} AND target_id = ${page.id}`;
    }
  };
  const unconfiguredLangs = [...new Set(all.map((it) => it.lang).filter((l) => l && !app.languages.all.includes(l)))].sort();
  let importedCount = 0;
  let commentCount = 0;
  let termCount = 0;

  // Match exact, scheme-switched (http/https), percent-decoded umlaut, and WP resized (-300x200 / -scaled) media URLs.
  const localUrl = (found: string) => {
    const clean = found.replace(/[.,;:!?)\]]+$/, "");
    const trail = found.slice(clean.length);
    const qIdx = clean.search(/[?#]/);
    const basePart = qIdx >= 0 ? clean.slice(0, qIdx) : clean;
    const suffix = (qIdx >= 0 ? clean.slice(qIdx) : "") + trail;
    const key = normMediaKey(basePart);
    const hit = mediaByKey.get(key) ?? mediaByKey.get(stripWpSize(key));
    if (hit) return hit.local + suffix;
    return found;
  };
  const baseHostPath = isBaseHttp ? baseNoSlash.replace(/^https?:\/\//i, "") : "";
  const baseHrefRe = baseHostPath
    ? new RegExp(`(href=["'])https?:\\/\\/${RegExp.escape(baseHostPath)}(?:\\/(?!wp-content\\/)([^"'#?]*)|(?=["'#?]))`, "gi")
    : null;
  const oldUploadsRe = baseHostPath
    ? new RegExp(`https?:\\/\\/${RegExp.escape(baseHostPath)}\\/wp-content\\/uploads\\/[^\\s"'<>]+`, "gi")
    : null;
  const recordUnrewrittenMedia = (pageId: number, title: string, html: string) => {
    if (!oldUploadsRe || !html.includes("wp-content/uploads/")) return;
    for (const m of html.matchAll(oldUploadsRe)) {
      const entry = unrewrittenMedia.getOrInsertComputed(pageId, () => ({ title, urls: new Set() }));
      entry.urls.add(m[0]);
    }
  };
  const fixImgDimensions = (html: string) => !mediaByLocal.size || !html.includes("<img") ? html : html.replace(/<img\b([^>]*)>/gi, (whole, attrs: string) => {
    const src = attrs.match(/\bsrc=["']([^"']+)["']/i)?.[1]?.split(/[?#]/, 1)[0];
    if (!src) return whole;
    const nat = mediaByLocal.get(src);
    if (!nat) return whole;
    const wMatch = attrs.match(/\bwidth=(["']?)(\d+)\1/i);
    const hMatch = attrs.match(/\bheight=(["']?)(\d+)\1/i);
    if (!wMatch || !hMatch) return whole;
    const w = Number(wMatch[2]), h = Number(hMatch[2]);
    if (!w || !h) return whole;
    const natRatio = nat.w / nat.h;
    const distorted = Math.abs(w / h - natRatio) / natRatio > 0.05;
    if (!distorted && w <= nat.w) return whole;
    const newW = w > nat.w ? nat.w : w;
    const newH = w > nat.w ? nat.h : Math.round(newW * nat.h / nat.w);
    return `<img${attrs
      .replace(/\bwidth=(["']?)\d+\1/i, `width="${newW}"`)
      .replace(/\bheight=(["']?)\d+\1/i, `height="${newH}"`)}>`;
  });
  const rewriteUrls = (html: string) => {
    let out = html;
    if (mediaByKey.size && out.includes("http")) out = out.replace(/https?:\/\/[^\s"'<>]+/gi, localUrl);
    if (baseHrefRe) out = out.replace(baseHrefRe, (_, attr, path) => `${attr}/${path ?? ""}`);
    return fixImgDimensions(out);
  };
  const formatHtml = (raw: string, onAttachment?: (id: number, att: AttachmentInfo) => void) => {
    const isGutenberg = /<!--\s*wp:/.test(raw);
    const { html, restore } = maskLiterals(raw);
    const builder = builderShortcodes(cleanGutenbergHtml(html), attachments, urlRewrites, onAttachment);
    const cleaned = restore(galleries(captions(builder), attachments, urlRewrites, onAttachment));
    return isGutenberg ? cleaned : classicHtml(cleaned);
  };

  function* acfBlocks(html: string, type: string) {
    for (const match of html.matchAll(/<!--\s*(\/?)wp:(acf\/[\w-]+)\s*({(?:(?!-->)[\s\S])*?})?\s*(\/?)-->/g)) {
      const [, close, name, json, single] = match;
      const assigned = groups.filter(g => matchesBlock(g, name, type));
      if (!assigned.length) continue;
      let parsed;
      try { parsed = JSON.parse(json || "{}"); }
      catch { continue; }
      const { data, ...attrs } = parsed;
      yield { match, close, name, single, assigned, data: data ?? {}, attrs };
    }
  }
  for (const batch of batches(ordered)) {
    await runBatch(app, async () => {
      for (const item of batch) {
        const isPublishedOrFuture = isItemPublic(item);
        const targetParent = (item.origParent && pageByOrigId.get(item.origParent)) || parent;
        const lang = app.languages.all.includes(item.lang) ? item.lang : targetLang;
        const group = lang === item.lang && item.translations;
        const members = group ? groupItems.get(group)! : [item];
        const prot = resolveProtection(members);
        if (group && ambiguous.has(group)) {
          prot.isPrivate = true;
          prot.conflict = "multiple translation targets locked";
          if (!prevPage.has(item.origId)) {
            report(0, item.title, "multiple translation targets, translation skipped");
            continue;
          }
        }
        const visible = !prot.isPrivate && (hasMenu ? members.some(it => menuIds.has(it.origId)) : item.type !== "post");
        const pluginPage = !prot.isPrivate && !prot.password && !prot.start && item.type === "page" && !hasFields(item);
        const blank = pluginPage && !withoutWoo(item.rawContent).replace(/<!--\s*\/?wp:shortcode\s*-->/g, "").trim();
        const existingId = item.origId ? prevPage.get(item.origId) : undefined;
        if (existingId) {
          const existing = await cm.node(existingId);
          await tightenProtection(existing, prot, item.title);
          registerPage(item, existing, lang);
          pageOf.set(item, existing);
          if (pending.has(existing.id)) {
            if (blank && !item.rawContent.trim()) empty.push(item);
            // The page was committed before the forward references in its ACF blocks could be resolved.
            if (savedBlocks.size) for (const { match, assigned, data } of acfBlocks(maskLiterals(item.rawContent).html, item.type)) {
              const id = savedBlocks.get(item.origId + ":acf:" + match.index);
              if (id) blocks.set(id, { assigned, data });
            }
          }
          pageIds.add(existing.id);
          continue;
        }
        const original = group ? translated.get(group) : undefined;
        const seo = seoMeta(item.meta);
        // a page WordPress leaves to a plugin (the shop, the posts page, the cart) is empty or only the plugin's
        // shortcode, with no blocks and no fields of its own (ACF refers to them by "field_…" keys): the site's page of that
        // title is it; one that only a plugin fills, Qino has no use for
        if (!original && blank) {
          const wooMod = /\[woocommerce_cart\b|wp:woocommerce\/cart\b/.test(item.rawContent) ? "cms.cont.shop.cart"
            : /\[woocommerce_checkout\b|wp:woocommerce\/checkout\b/.test(item.rawContent) ? "cms.cont.shop.address"
            : /\[woocommerce_my_account\b/.test(item.rawContent) ? "cms.cont.shop.my.orders" : "";
          let same = wooMod ? await (await cm.nodeByModule(wooMod))?.page() : undefined;
          if (!same) {
            if (dirtyParents.has(targetParent.id)) {
              await clearDirtyParents();
              parent = await cm.node(parentPageId);
            }
            same = await titled(await cm.node(targetParent.id), item.title, lang);
          }
          if (same) {
            const current = same.vs.module;
            if (replaceSite && chosenLayout && typeof current === "string" && current.startsWith("cms.layout.") &&
              current !== chosenLayout && current !== "cms.layout.backend" && current !== "cms.layout.system") {
              await same.set("module", chosenLayout);
            }
            if (group) translated.set(group, same);
            if (item.origId) pageByOrigId.set(item.origId, same);
            pageOf.set(item, same);
            keepLink(item, same);
            continue;
          }
          if (item.rawContent.trim()) continue;
          empty.push(item);
        }
        const settings: Record<string, string> = {};
        if (seo.robots) settings.wp_robots = seo.robots;
        if (chosenLayout === "cms.layout.wp.1") {
          const { container, sidebar } = pageLayout(item.meta, item.type === "post" && !!design?.narrowPosts);
          if (container) settings.container = container;
          if (sidebar) settings.sidebar = sidebar;
        }
        const page = original ?? await createNode(targetParent, {
          access: prot.isPrivate ? 0 : 1,
          visible,
          online_start: prot.start || item.pubDate || 0,
          searchable: isPublishedOrFuture && !seo.noindex,
          ...(Object.keys(settings).length && { settings }),
        });
        if (original && seo.robots && !page.settings.wp_robots()) await page.settings.wp_robots(seo.robots);
        if (group && !original) translated.set(group, page);
        registerPage(item, page, lang);
        if (!original) pageOf.set(item, page);
        if (item.skippedWidgets.length) {
          const entry = skippedWidgets.getOrInsertComputed(page.id, () => ({ title: item.title, widgets: new Set() }));
          for (const w of item.skippedWidgets) entry.widgets.add(w);
        }
        await tightenProtection(page, prot, item.title);
        const prefix = targetParent.id !== parent.id ? (await targetParent.urlSeo(lang)).replace(/\/+$/, "") : lang;
        await namePage(page, lang, item.title, item.slug && `${prefix || lang}/${decodePath(item.slug)}`);
        if (seo.description || item.excerpt) await page.text("_description", lang, seo.description || item.excerpt);
        if (seo.title) await page.text("_title", lang, seo.title);
        if (seo.shareTitle) await page.text("_share_title", lang, seo.shareTitle);
        if (seo.shareDescription) await page.text("_share_description", lang, seo.shareDescription);
        if (!original && acf && item.type !== (visible ? "page" : "post")) await app.db.table("wp_acf_post").insert({ page_id: page.id, post_type: item.type });
        const flex = await page.cont("main", "cms.cont.flexible");
        {
          if (!flex.settings.__inited()) await flex.set("settings", JSON.stringify({ ...flex.vs.settings ? JSON.parse(String(flex.vs.settings)) : {}, __inited: true })); // the flexible would add a starter of its own
          const parents = [{ node: flex, name: "" }];
          // the original's text, form, and reusable blocks, in order; a translation fills them first
          const { texts, pageForms, pageReusables } = contentsOf(page);
          let next = 0, formNext = 0, reusableNext = 0;
          // the title on top, as WordPress themes show it; posts with their date and author
          const date = item.type === "post" && item.pubDate ? new Date(item.pubDate * 1000) : undefined;
          const author = item.author ? authors.get(item.author) : undefined;
          const authorName = author?.name || item.author;
          const byline = item.type === "post" ? [
            date ? `<time datetime="${date.toISOString()}">${hee(date.toLocaleDateString(lang, { dateStyle: "long" }))}</time>` : "",
            authorName ? hee(authorName) : "",
          ].filter(Boolean).join(" · ") : "";
          const titleHidden = item.meta["site-post-title"] === "disabled"
            || item.meta["ast-banner-title-visibility"] === "disabled"
            || item.meta["ast-title-bar-display"] === "disabled"
            || item.meta["_generate-disable-headline"] === "true"
            || item.meta["_kad_post_title"] === "hide";
          let heading = (titleHidden ? "" : `<h1>${hee(item.title)}</h1>`) + (byline ? `<p>${byline}</p>` : "");
          // a WXR of our own export carries that title already
          const own = new RegExp(`^\\s*${RegExp.escape(`<h1>${hee(item.title)}</h1>`)}(\\s*<p><time [^>]*>[^<]*</time>(?: · [^<]*)?</p>)?`);
          const onAtt = trackAttachment(page.id, item.title, lang);
          const addReusable = async (refId: number) => {
            const src = reusables.get(refId);
            if (!src) return;
            const restricted = src.status !== "publish" || src.password;
            if (restricted && !canEmbed(src, prot)) {
              report(page.id, src.title, "protected block skipped");
              return;
            }
            if (!hasReusable || restricted) {
              await remember("copy", refId, page.id);
              return writeText(src.rawContent);
            }
            const html = markShortcodes(page.id, item.title, rewriteUrls(formatHtml(src.rawContent, onAtt)));
            if (original) {
              const existing = pageReusables[reusableNext++];
              const existingSlug = existing ? String(existing.settings.slug() || "") : "";
              const blockPage = existingSlug ? await cm.nodeByPath(["system", "reusable", existingSlug]) : undefined;
              if (blockPage) {
                await remember("block", refId, blockPage.id);
                await blockPage.title(lang, src.title || existingSlug);
                const rFlex = await blockPage.cont("main", "cms.cont.flexible");
                const rText = [...(await rFlex.conts()).values()].find((c) => c.vs.module === "cms.cont.text")
                  ?? await rFlex.createCont({ module: "cms.cont.text" });
                await rText.text("main", lang, html);
              }
              return;
            }
            if (!syncedReusables.has(refId)) {
              const block = await ensureReusableBlock(app, src.slug, src.title || src.slug, html, lang);
              await remember("block", refId, block.id);
              syncedReusables.add(refId);
            }
            const cont = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.wp.reusable");
            await cont.settings.slug(src.slug);
            pageReusables.push(cont);
          };
          const masked = maskLiterals(item.rawContent);
          const addText = async (raw: string): Promise<void> => {
            // synced reusable block (`<!-- wp:block {"ref":123} /-->`)
            const reusable = reusables.size ? raw.matchAll(BLOCK_REF).find(m => reusables.has(Number(m[1]))) : null;
            if (reusable) {
              await addText(raw.slice(0, reusable.index));
              await addReusable(Number(reusable[1]));
              return addText(raw.slice(reusable.index! + reusable[0].length));
            }
            // a Contact Form 7 shortcode becomes a form of its own, a video (YouTube, Vimeo) a video block, between the texts around it
            const shortcode = forms.size ? raw.matchAll(FORM_REF).find(m => forms.has(m[1])) : null;
            if (shortcode) {
              await addText(raw.slice(0, shortcode.index));
              await addForm(forms.get(shortcode[1])!);
              return addText(raw.slice(shortcode.index! + shortcode[0].length));
            }
            const embed = findEmbed(raw);
            if (embed) {
              await addText(raw.slice(0, embed.index));
              if (original) { /* the original has it */ }
              else if (videoEmbed(embed.url)) {
                const block = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.video.embed");
                await block.settings.url(embed.url);
                if (fullSite && !block.settings.consent()) warnings.push(await t`“${item.title}” — check the external video. Enable “Load only after a click” to delay loading the player.`);
              }
              else if (/^https?:\/\//.test(embed.url)) await addText(`<p><a href="${hee(embed.url)}">${hee(embed.url)}</a></p>`);
              return addText(raw.slice(embed.index + embed.length));
            }
            await writeText(masked.restore(raw));
          };
          const writeText = async (raw: string) => {
            let body = heading + formatHtml(raw, onAtt).replace(heading ? own : /^$/, "");
            if (!body.replace(/<p>\s*<\/p>/g, "").trim()) return;
            heading = "";
            body = markShortcodes(page.id, item.title, rewriteUrls(body));
            recordUnrewrittenMedia(page.id, item.title, body);
            // top level: a section, the shape of a page in cms.layout.standard.2 (gives the content its width)
            let textBlock = original && texts[next++];
            if (!textBlock) {
              textBlock = parents.length === 1
                ? await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.text")
                : await parents.at(-1)!.node.createCont({ module: "cms.cont.text" });
              if (!original) texts.push(textBlock);
            }
            await textBlock.text("main", lang, body);
          };
          const addForm = async ({ id, template }: { id: number; template: string }) => {
            const { fields: list, submit } = cf7Fields(template);
            let form = original ? pageForms[formNext++] : undefined;
            if (!form) {
              if (original) return;
              form = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.form");
              pageForms.push(form);
            }
            await remember("copy", id, form.id);
            const fields = await form.cont("main", "cms.cont.form.fields");
            const existingOrder = original ? String(fields.settings.field_order() ?? "").split(",").filter(Boolean) : [];
            for (let i = 0; i < list.length; i++) {
              const f = list[i];
              const fieldName = original ? (existingOrder.includes(f.name) ? f.name : existingOrder[i] ?? f.name) : f.name;
              if (!original) {
                await fields.settings.fields[fieldName]({ type: f.type, required: f.required, ...(f.autocomplete && { autocomplete: f.autocomplete }) });
              }
              await fields.text(fieldName + "_title", lang, f.label);
              if (f.options.length) await fields.text(fieldName + "_options", lang, f.options.join("\n"));
            }
            if (!original) await fields.settings.field_order(list.map((f) => f.name).join(","));
            if (submit) await form.text("button_submit", lang, submit);
          };
          let pos = 0;
          if (!original && groups.length && app.modules.get("cms.cont.wp.acf")) {
            for (const { match, close, name, single, assigned, data, attrs } of acfBlocks(masked.html, item.type)) {
              if (close) {
                if (parents.at(-1)!.name !== name) continue;
                await addText(masked.html.slice(pos, match.index));
                parents.pop();
                pos = match.index + match[0].length;
                continue;
              }
              const usePostMeta = parents.length === 1 && !Object.keys(data).length &&
                assigned.some(g => valueFields(g.fields).some(f => f.name && item.meta["_" + f.name] === f.key));
              attrs.name = name;
              await addText(masked.html.slice(pos, match.index));
              const block = single ? attrs : { blockName: name, attrs };
              const cont = await parents.at(-1)!.node.createCont({
                module: "cms.cont.wp.acf",
                settings: { group: assigned[0].key, block: JSON.stringify(block), usePostMeta },
              });
              if (!single) parents.push({ node: cont, name });
              if (!usePostMeta) {
                blocks.set(cont.id, { assigned, data });
                await remember("acf:" + match.index, item.origId, cont.id);
              }
              pos = match.index + match[0].length;
            }
          }
          await addText(masked.html.slice(pos));
        }
        const thumbFileId = item.thumbnailId ? fileByOrigId.get(item.thumbnailId) : undefined;
        if (thumbFileId && !original) await page.addFile(await app.dbFiles.file(thumbFileId), "image");
        const authorId = item.author ? users.get(authors.get(item.author)?.id ?? 0) : undefined;
        if (item.sticky || authorId) {
          await upsertPageMeta(app, page.id, { ...(item.sticky && { sticky: true }), ...(authorId && { authorId }) });
        }
        for (const term of item.terms) {
          await linkTerm(page.id, term);
          termCount++;
        }
        if (hasComments && (item.comments.length || members.every(it => it.commentsOpen))) {
          const idMap = new Map<number, number>();
          for (const c of item.comments) {
            const newId = Number(await app.db.table("wp_comment").insert({
              page_id: page.id,
              parent_id: idMap.get(c.origParent) ?? 0,
              usr_id: 0,
              author_name: c.author.slice(0, 120),
              author_email: c.email.slice(0, 200),
              body: c.body.slice(0, 4000),
              status: c.approved ? "approved" : "pending",
              created: c.created,
            }));
            if (c.origId) idMap.set(c.origId, newId);
            commentCount++;
          }
          if (app.modules.get("cms.cont.wp.comments") && !(await flex.conts()).values().some((c) => c.vs.module === "cms.cont.wp.comments")) {
            await flex.createCont({ module: "cms.cont.wp.comments" });
          }
        }
        if (!original) { pageIds.add(page.id); importedCount++; }
        pending.add(page.id);
        await remember("page", item.origId, page.id, hadPassword.has(page.id));
      }
    });
  }
  await clearDirtyParents();
  parent = await cm.node(parentPageId);
  // Reorder only the imported entries, leaving the other siblings' positions and redirects intact.
  const place = async (page: Node, basis: number) => {
    const old = Number(page.vs.basis);
    await page.set({ basis, sort: await nextSort(basis, "p") });
    dirtyParents.add(basis);
    if (old === basis) return;
    dirtyParents.add(old);
    await page.urlsGen();
    await checkUrls(page);
  };
  const reclaimUrls = async (oldNode: Node, page: Node) => {
    for (const wanted of taken.get(page) ?? []) {
      if (wanted.holder !== oldNode.id || redirects.has(wanted.url)) continue;
      await oldNode.urlSet(wanted.lang, { url: "" });
      await page.urlSet(wanted.lang, { url: wanted.url, custom: 1 });
      await oldNode.urlsGen(wanted.lang);
      taken.set(page, taken.get(page)!.filter(entry => entry !== wanted));
    }
  };
  // the WordPress menu: what it lists is shown in the navigation, in its order (and menu-defined nesting); the rest is not
  const menu = rawMenu.flatMap(entry => {
    const page = pageByOrigId.get(entry.objectId);
    return page ? [{ entry, page }] : [];
  });
  const inMenu = new Set(menu.map(x => x.page));
  const submenu = new Map<number, number>();
  const service = replaceSite ? await cm.nodeByPath(["service"]) : undefined;
  if (menu.length) {
    const menuPageByItemId = new Map(menu.map(({ entry, page }) => [entry.id, page]));
    if (replaceSite) for (const page of pageByOrigId.values()) {
      if (!page.vs.visible || inMenu.has(page) || !pageIds.has(page.id) || Number(page.vs.basis) === service?.id) continue;
      await page.set("visible", false);
    }
    for (const { entry, page } of menu) {
      const menuParent = entry.menuParent ? menuPageByItemId.get(entry.menuParent) : undefined;
      if (menuParent) submenu.set(page.id, menuParent.id);
      if (!replaceSite && !pending.has(page.id)) continue;
      if (replaceSite && Number(page.vs.access) > 0) await page.set("visible", true);
      const basis = Number(page.vs.basis);
      await place(page, menuParent && basis === parent.id && !await menuParent.in(page) ? menuParent.id : basis);
    }
    // full-site migration: hide existing non-imported menu siblings and transfer matching titles' URLs & redirects
    // Only the home redirect follows the selected replacement.
    if (replaceSite) {
      for (const sibling of (await parent.children({ type: "p" })).values()) {
        if (!sibling.vs.visible || inMenu.has(sibling) || pageIds.has(sibling.id)) continue;
        await sibling.set("visible", false);
        if (frontPage || sibling.id !== Number(redirects.get("")) || design?.blogHome) continue;
        const title = String(await sibling.title(targetLang)).toLowerCase();
        for (const page of inMenu) {
          if (String(await page.title(targetLang)).toLowerCase() === title) frontPage = { page };
        }
      }
    }
  }
  // full-site migration: replace matching starter service pages (e.g. Imprint, Privacy) with imported non-menu pages
  if (service) {
    const byServiceTitle = new Map<string, Node>();
    for (const [it, p] of pageOf) {
      if (it.type !== "page" || Number(p.vs.access) === 0 || protectedIds.has(it.origId) || !pageIds.has(p.id) || inMenu.has(p) || Number(p.vs.basis) !== parent.id) continue;
      for (const l of pageLangs.get(p) ?? [targetLang]) {
        const t = String(await p.title(l) ?? "").trim().toLowerCase();
        if (t) byServiceTitle.set(t, p);
      }
    }
    for (const svc of (await service.children({ type: "p" })).values()) {
      if (!svc.vs.visible || pageIds.has(svc.id)) continue;
      let match: Node | undefined;
      for (const l of app.languages.all) {
        const t = String(await svc.title(l) ?? "").trim().toLowerCase();
        if (t && byServiceTitle.has(t)) { match = byServiceTitle.get(t); break; }
      }
      if (!match) continue;
      await svc.set("visible", false);
      await match.set("visible", true);
      await service.insertBefore(match, svc);
      await reclaimUrls(svc, match);
    }
  }
  // the posts page: WordPress names it in an option a WXR lacks; the site's blog, else the one page left empty
  const posts = [...pageOf].filter(([item]) => item.type === "post").map(([, page]) => page);
  const blog = ["cms.cont.wp.blog", "cms.cont.blog"].find((name) => app.modules.get(name));
  if (posts.length && blog) {
    let list = savedBlog ? await cm.node(savedBlog) : await cm.nodeByModule(blog);
    const blogHome = !frontPage && design?.blogHome && blog === "cms.cont.wp.blog" && (!list || !!savedBlog);

    if (!list && (blogHome || empty.length === 1)) {
      await runBatch(app, async () => {
        let home;
        if (blogHome) {
          home = await parent.createChild({ module: chosenLayout, visible: false, access: 1, searchable: true });
          await namePage(home, targetLang, siteName || "Blog");
        } else home = pageOf.get(empty[0])!;
        list = await (await (await home.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", blog);
        if (blogHome) await remember("blog", parent.id, list.id);
      });
    }
    if (list) {
      const home = await list.page();
      if (blogHome) {
        frontPage = { page: home };
        pageLangs.set(home, new Set([targetLang]));
      }
      // Derive archive paths only from links published in the old navigation.
      const links = blogHome && design.menuLinks;
      if (links) {
        const perPage = Number(list.settings.perPage());
        const counts = new Map([["", 0]]);
        for (const { type, status, terms } of items) {
          if (type !== "post" || status !== "publish") continue;
          counts.set("", counts.get("")! + 1);
          for (const { taxonomy, slug } of terms) {
            if (taxonomy === "category") counts.set(slug, (counts.get(slug) ?? 0) + 1);
          }
        }
        const paged = perPage > 0 && links.has(base + "page/2/");
        for (const link of [base, ...links]) {
          if (!link.startsWith(base)) continue;
          const prefix = link.slice(base.length);
          const slug = prefix && prefix.match(/(?:^|\/)category\/([^/?#]+)\/$/)?.[1];
          if (slug === undefined || !counts.has(slug)) continue;
          const query = new URLSearchParams();
          if (slug) query.set("wp_cat", slugify(slug));
          const request = decodePath(prefix);
          if (prefix) archives.set(request, "?" + query);
          const pages = paged ? Math.ceil(counts.get(slug)! / perPage) : 1;
          for (let n = 2; n <= pages; n++) {
            query.set("wp_blog_page", String(n));
            archives.set(request + "page/" + n + "/", "?" + query);
          }
        }
      }
      if (archives.size) {
        const path = (URL.parse(String(await app.settings.core.url))?.pathname ?? "/").replace(/\/*$/, "/") + await home.urlSeo(targetLang);
        for (const [request, query] of archives) aliases.set(request, path + query);
      }
      // The first run may have finished without a blog while the old home page was offline.
      const switching = blogHome && redirects.get("") !== String(home.id);
      const moving = posts.filter(page => (switching || pending.has(page.id)) && Number(page.vs.basis) === parent.id);
      // A post nested in the navigation keeps its menu parent and also belongs to the blog.
      if (submenu.size && blog === "cms.cont.wp.blog") {
        const saved = list.settings.__menuPosts<Record<number, number>>() ?? {};
        const added: Record<number, number> = {};
        for (const { id, vs } of posts) {
          const basis = Number(vs.basis);
          if (submenu.get(id) === basis && saved[id] !== basis) added[id] = basis;
        }
        if (Object.keys(added).length) await list.settings.__menuPosts({ ...saved, ...added });
      }
      for (const batch of batches(moving)) {
        await runBatch(app, async () => {
          for (const page of batch) await place(page, home.id);
        });
      }
      // clear content blocks under home (e.g. cms.cont.wp.blog) so their cached #parent points at the fresh home node
      const clearConts = async (n: Node) => {
        for (const c of await n.conts()) await clearConts(c);
        if (n !== home) cm.clearCache(n.id);
      };
      if (moving.length) await clearConts(home);
    }
  }
  // WordPress static front page (its <link> is the site's root): set as start page if none exists or `replaceSite` is enabled
  if (frontPage) {
    const { item, page } = frontPage;
    permalinks.set("", String(page.id));
    if (item?.slug) aliases.set(decodePath(item.slug) + "/", String(page.id));
    for (const lang of pageLangs.get(page) ?? []) aliases.set(lang + "/", String(page.id));
  }
  const productRes = shop
    ? await importProducts(app, all.filter(isProduct), {
      parent, lang: targetLang, files: fileByOrigId, attachments, urlRewrites, linkTerm, replaceSite, chosenLayout, productCategoryBase, keepLink, namePage, rewriteUrls, formatHtml, markShortcodes, createContFast, prevProduct, prevVariation, remember, report,
    })
    : { count: 0, reviews: 0, customTaxClasses: [] };
  // Only move our own unchanged aliases. Keep the record even if someone removed a redirect.
  const paths = new Map([...aliases, ...permalinks]);
  for (const batch of batches([...paths.keys()])) {
    await runBatch(app, async () => {
      const used = new Map((await app.db.query`SELECT url, page_id FROM page_url WHERE ${sql.in("url", batch)}`).map(r => [String(r.url), String(r.page_id)]));
      // Moving a page may itself have created a redirect since the title was assigned.
      const previous = new Map<string, { source: string; redirect: string; kind: string }>();
      const live = new Map<string, string>();
      for (const r of await app.db.query`SELECT request, redirect, source, kind FROM wp_import_redirect WHERE ${sql.in("request", batch)}
        UNION ALL SELECT request, redirect, NULL, NULL FROM page_redirect WHERE ${sql.in("request", batch)}`) {
        if (r.source == null) live.set(r.request, r.redirect);
        else previous.set(r.request, { source: r.source, redirect: r.redirect, kind: r.kind });
      }
      const rows = [], records = [];
      for (const request of batch) {
        const target = paths.get(request)!;
        const current = live.get(request), saved = previous.get(request);
        const kind = permalinks.has(request) ? "page" : target.startsWith("/") ? "archive" : "former";
        if (used.has(request) || request.length > 191) {
          if (used.get(request) !== target) conflicts.add(request);
          continue;
        }
        if (current === target) continue;
        if (saved || current !== undefined) {
          const oldHome = !request && replaceSite && !saved && Number(current) && !pageIds.has(Number(current)) && await cm.node(Number(current));
          const own = saved?.source === importSource && saved.redirect === current &&
            (saved.kind === "former" && kind === "page" || saved.kind === "archive" && kind === "archive");
          if (!own && !(oldHome && oldHome.exists())) {
            conflicts.add(request);
            continue;
          }
          const updated = await app.db.exec`UPDATE page_redirect SET redirect = ${target} WHERE request = ${request} AND redirect = ${current}`;
          if (!updated.affectedRows) { conflicts.add(request); continue; }
          if (oldHome) {
            await oldHome.set("visible", false);
            await reclaimUrls(oldHome, frontPage!.page);
          }
          await app.db.table("wp_import_redirect").ensure({ request, source: importSource, redirect: target, kind });
        } else {
          rows.push(sql`(${request}, ${target})`);
          records.push(sql`(${request}, ${importSource}, ${target}, ${kind})`);
        }
      }
      if (rows.length) {
        await app.db.exec`INSERT INTO page_redirect (request, redirect) VALUES ${sql.join(rows)}`;
        await app.db.exec`INSERT INTO wp_import_redirect (request, source, redirect, kind) VALUES ${sql.join(records)}`;
      }
    });
  }
  for (const entries of taken.values()) for (const { url } of entries) conflicts.add(url);
  for (const request of conflicts) warnings.push(await t`Address already in use or changed. Check ${"/" + request}.`);
  commentCount += productRes.reviews;
  const products = productRes.count;
  if (products && fullSite && app.modules.get("starter.shop")) {
    warnings.push(await t`Shop — check the introduction above the products and replace any sample text.`);
  }
  const missingPages = new Set<number>(), missingMedia = new Set<number>(), missingUsers = new Set<number>();
  const hasAcfCont = !!app.modules.get("cms.cont.wp.acf");
  if (groups.length) {
    const pages = new Map(Array.from(pageByOrigId, ([id, page]) => [id, page.id]));
    const ids = { pages, missingPages, users, missingUsers, terms, media: fileByOrigId, missingMedia };
    for (const [cont, block] of blocks) {
      for (const group of block.assigned) {
        const values = fromMeta(group.fields, block.data, "", { ...ids, block: true });
        if (savedBlocks.size) {
          for (const key of Object.keys(await getPageFields(app, cont, group.key))) delete values[key];
        }
        if (Object.keys(values).length) await setPageFields(app, cont, group.key, values);
      }
    }
    const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
    for (const [item, page] of pageOf) {
      const hashes = fieldHashes.get(item.origId) ?? {};
      for (const group of groups) {
        const values = fromMeta(group.fields, item.meta, "", ids);
        if (!Object.keys(values).length) continue;
        // A later media download may fill a reference. Never overwrite a field edited or removed in Qino.
        const existing = prevPage.has(item.origId) ? await getPageFields(app, page.id, group.key) : {};
        for (const [key, value] of Object.entries(values)) {
          const field = group.key + ":" + key;
          const current = Object.hasOwn(existing, key) ? hash(existing[key]) : undefined;
          const next = hash(value);
          if (hashes[field] !== current || current === next) delete values[key];
          else hashes[field] = next;
        }
        if (!Object.keys(values).length) continue;
        await runBatch(app, async () => {
          await setPageFields(app, page.id, group.key, values);
          if (item.origId) await app.db.exec`UPDATE wp_import_map SET fields = ${JSON.stringify(hashes)}
            WHERE source = ${importSource} AND kind = ${"page"} AND orig_id = ${item.origId}`;
          // Attach a public display block for page-level ACF groups (matching post_type, not block/options-only) unless already present.
          if (hasAcfCont && matches(group.location, { post_type: item.type })) {
            const flex = await page.cont("main", "cms.cont.flexible");
            const existing = [...(await flex.conts()).values()].some((c) => c.vs.module === "cms.cont.wp.acf" && c.settings.group() === group.key);
            if (!existing) await flex.createCont({ module: "cms.cont.wp.acf", settings: { group: group.key } });
          }
        });
      }
    }
  }
  await clearDirtyParents();
  const finished = [...pageIds].filter(id => pending.has(id));
  for (const batch of batches(finished)) {
    await app.db.exec`UPDATE wp_import_map SET pending = ${false} WHERE source = ${importSource} AND kind = ${"page"}
      AND ${sql.in("target_id", batch)}`;
  }
  invalidateCache(app);
  for (const { title, shortcodes } of unknownShortcodes.values()) {
    for (const code of shortcodes) {
      if (/hours|öffnungszeiten|oeffnungszeiten|horaires/i.test(code)) {
        warnings.push(await t`“${title}” — opening hours are missing (${code}). Enter the hours as text.`);
      } else if (/rechner|calculat/i.test(code)) {
        warnings.push(await t`“${title}” — the calculator is missing (${code}). Add a link to a quote request.`);
      } else warnings.push(await t`“${title}” — visitors cannot see ${code}. Replace the command in the editor with text or a link.`);
    }
  }
  for (const { title, widgets } of skippedWidgets.values()) {
    for (const widget of widgets) {
      if (widget === "google_maps") warnings.push(await t`“${title}” — the map is missing. Add a link to the location.`);
      else warnings.push(await t`“${title}” — ${widget} is missing. Add the content as text or a link.`);
    }
  }
  return {
    warnings,
    imported: importedCount, products, comments: commentCount, terms: termCount, media: mediaCount,
    pageIds: [...pageIds], missingPages: [...missingPages], missingMedia: [...missingMedia], missingUsers: [...missingUsers],
    unknownShortcodes: [...unknownShortcodes.values()].map(entry => ({ ...entry, shortcodes: [...entry.shortcodes] })),
    skippedWidgets: [...skippedWidgets.entries()].map(([pageId, entry]) => ({ pageId, title: entry.title, widgets: [...entry.widgets] })),
    skippedPostTypes: [...skippedTitles.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([type, titles]) => ({ type, count: titles.length })),
    skippedMenuItems, lockedPages, accessConflicts,
    unrewrittenMedia: [...unrewrittenMedia.entries()].map(([pageId, entry]) => ({ pageId, title: entry.title, urls: [...entry.urls] })),
    untranslatedMedia: [...untranslatedMedia.values()].map((entry) => ({ pageId: entry.pageId, title: entry.title, lang: entry.lang, attachments: [...entry.attachments] })),
    unconfiguredLangs,
    customTaxClasses: productRes.customTaxClasses,
  };
}

/** The child page of that title, if there is one. */
async function titled(parent: Node, title: string, lang: string): Promise<Node | undefined> {
  const want = title.trim().toLowerCase();
  for (const page of (await parent.children({ type: "p" })).values()) {
    if (String(await page.title(lang) ?? "").trim().toLowerCase() === want) return page;
  }
}

/** WooCommerce products into the site's first product list, else onto a page "Shop"; variations become
 *  variants, categories and tags terms. WooCommerce's default units: kg and cm. */
async function importProducts(app: App, items: WxrItem[], {
  parent, lang, files, attachments, urlRewrites, linkTerm, replaceSite, chosenLayout, productCategoryBase, keepLink, namePage, rewriteUrls, formatHtml, markShortcodes, createContFast, prevProduct, prevVariation, remember, report,
}: {
  parent: Node; lang: string; files: Map<number, number>; attachments: Map<number, AttachmentInfo>;
  urlRewrites: Map<string, string>; linkTerm: (pageId: number, term: WxrItem["terms"][number]) => Promise<void>;
  replaceSite: boolean; chosenLayout: string; productCategoryBase: string;
  namePage: (page: Node, lang: string, title: string, wanted?: string) => Promise<void>;
  keepLink: (item: WxrItem, node: Node) => void; rewriteUrls: (html: string) => string; formatHtml: (raw: string) => string;
  markShortcodes: (pageId: number, title: string, html: string) => string; createContFast: (owner: Node, fields?: Record<string, unknown>) => Promise<Node>;
  report: (pageId: number, title: string, reason: string) => void; prevProduct: Map<number, number>; prevVariation: Map<number, number>;
  remember: (kind: string, origId: number, targetId: number) => Promise<unknown>;
}): Promise<{ count: number; reviews: number; customTaxClasses: string[] }> {
  const products = items.filter(item => item.type === "product");
  if (!products.length) return { count: 0, reviews: 0, customTaxClasses: [] };
  let list = await cms(app).nodeByModule("cms.cont.shop.category");
  if (!list) {
    const page = await titled(parent, "Shop", lang) ?? await parent.createChild({ access: 1, visible: true, searchable: true, ...(chosenLayout && { module: chosenLayout }) });
    if (!await page.title(lang)) await namePage(page, lang, "Shop");
    list = await (await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.category");
  }
  const shopPage = await list.page();
  if (replaceSite) {
    const importedIds = new Set(prevProduct.values());
    for (const existing of (await list.conts()).values()) {
      if (existing.vs.module !== "cms.cont.shop.product" || importedIds.has(existing.id)) continue;
      await lock(existing);
    }
  }
  const stock = !!app.modules.get("cms.shop.stock");
  const hasReviews = !!app.modules.get("wp.shop_extras");
  const num = (v?: string) => Number(v) || 0;
  // the price in force (a sale's while it lasts), in minor units
  const price = (meta: Record<string, string>) => Math.round(num(meta._price || meta._sale_price || meta._regular_price) * 100);
  const sizes = (meta: Record<string, string>) => ({
    weight: num(meta._weight) * 1000, length: num(meta._length) * 10, width: num(meta._width) * 10, height: num(meta._height) * 10,
    sku: meta._sku ?? "", gtin: meta._global_unique_id ?? "",
    ...(stock && (meta._manage_stock === "yes" ? { stock: num(meta._stock) } : meta._stock_status === "outofstock" ? { stock: 0 } : {})),
  });
  const byOrigId = new Map<number, Node>();
  const customTaxClasses = new Set<string>();
  let count = 0, reviews = 0;
  for (const slice of batches(products)) {
    await runBatch(app, async () => {
      for (const item of slice) {
        const published = item.status === "publish" && !item.password;
        const prevId = item.origId ? prevProduct.get(item.origId) : undefined;
        if (prevId) {
          const existing = await cms(app).node(prevId);
          byOrigId.set(item.origId, existing);
          keepLink(item, Number(existing.vs.basis) === list!.id ? existing : await existing.page());
          continue;
        }
        const hiddenCatalog = published && item.visibility.includes("exclude-from-catalog");
        const searchable = published && !item.visibility.includes("exclude-from-search");
        let node: Node;
        let linkTarget: Node;
        if (hiddenCatalog) {
          const hiddenPage = await shopPage.createChild({ access: 1, visible: false, searchable, ...(chosenLayout && { module: chosenLayout }) });
          const prefix = (await shopPage.urlSeo(lang)).replace(/\/+$/, "") || lang;
          await namePage(hiddenPage, lang, item.title, item.slug && `${prefix}/${decodePath(item.slug)}`);
          const flex = await hiddenPage.cont("main", "cms.cont.flexible");
          await flex.set("settings", JSON.stringify({ __inited: true }));
          node = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.product");
          linkTarget = hiddenPage;
        } else {
          node = await createContFast(list, { module: "cms.cont.shop.product", access: published ? 1 : 0, visible: published, searchable });
          linkTarget = node;
        }
        if (!published) report(node.id, item.title, "protected product locked");
        await namePage(node, lang, item.title);
        const galleryFigures = (item.meta._product_image_gallery ?? "").split(",")
          .map((v) => Number(v.trim())).filter((id) => id && id !== item.thumbnailId)
          .map((id) => attachments.get(id)).filter((att): att is AttachmentInfo => !!att)
          .map((att) => attFigure(att, { rewrites: urlRewrites, thumbnail: true }));
        const parts = [item.excerpt, item.rawContent].map((h) => rewriteUrls(formatHtml(withoutWoo(h)))).filter(Boolean);
        if (galleryFigures.length) parts.push(`<figure class="wp-block-gallery has-nested-images">${galleryFigures.join("")}</figure>`);
        const text = parts.join("\n");
        if (text) await node.text("main", lang, markShortcodes(node.id, item.title, text));
        await app.db.table("shop_product").ensure({ id: node.id, price: price(item.meta), ...sizes(item.meta) });
        const taxClass = (item.meta._tax_class ?? "").trim();
        if (taxClass && taxClass !== "parent" && taxClass !== "standard") customTaxClasses.add(taxClass);
        const file = files.get(item.thumbnailId);
        if (file) await node.addFile(await app.dbFiles.file(file), "image");
        // its categories and tags
        for (const term of item.terms) {
          if (term.taxonomy !== "product_cat" && term.taxonomy !== "product_tag") continue;
          await linkTerm(node.id, term);
        }
        if (hasReviews && item.comments.length) {
          for (const c of item.comments) {
            await app.db.table("wp_product_review").insert({
              product_id: node.id,
              usr_id: 0,
              author_name: c.author.slice(0, 120),
              rating: c.rating,
              comment: c.body.slice(0, 2000),
              approved: c.approved,
              created: c.created,
            });
            reviews++;
          }
        }
        keepLink(item, linkTarget);
        await remember("product", item.origId, node.id);
        byOrigId.set(item.origId, node);
        count++;
      }
    });
  }
  if (reviews && app.modules.get("cms.cont.wp.reviews")) {
    const flex = await shopPage.cont("main", "cms.cont.flexible");
    const hasBlock = (await Promise.all([...(await flex.conts()).values()].map(async (s) => [...(await s.conts()).values()].some((c) => c.vs.module === "cms.cont.wp.reviews")))).some(Boolean);
    if (!hasBlock) {
      const rev = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.wp.reviews");
      await rev.settings.productOnly(true);
    }
  }
  const sort = new Map<Node, number>();
  for (const slice of batches(items.filter(item => item.type === "product_variation"))) {
    await runBatch(app, async () => {
      for (const item of slice) {
        const node = byOrigId.get(item.origParent);
        if (!node || prevVariation.has(item.origId) || item.status !== "publish" || item.password) continue;
        let prev = sort.get(node);
        if (prev === undefined) prev = Number(await app.db.one`SELECT max(sort) FROM shop_variant WHERE product_id = ${node.id}`) || 0;
        const n = prev + 1;
        sort.set(node, n);
        const id = await app.db.table("shop_variant").insert({ product_id: node.id, sort: n, ...sizes(item.meta), price: price(item.meta) || null });
        await remember("variation", item.origId, Number(id));
        // its name: the values it was chosen by ("Blue, L"), else WordPress' "T-Shirt - Blue, L" without the product
        const values = Object.entries(item.meta).filter(([key, value]) => key.startsWith("attribute_") && value).map(([, value]) => value);
        const name = values.length ? values.join(", ") : item.title.replace(/^.*? - /, "");
        await node.text(`variant_${id}`, lang, name);
      }
    });
  }
  const catBase = productCategoryBase.trim().replace(/^\/+|\/+$/g, "");
  if (catBase && app.modules.get("wp.redirects")) {
    const pattern = `${catBase}/*`;
    const target = (await shopPage.urlSeo(lang)).replace(/^\/+/, "");
    const exists = await app.db.one`SELECT 1 FROM wp_redirect_rule WHERE pattern = ${pattern}`;
    if (target && !exists) {
      await app.db.table("wp_redirect_rule").insert({
        pattern, target, status: 301, is_regex: false, active: true, hits: 0, created: unixTime(),
      });
    }
  }
  return { count, reviews, customTaxClasses: [...customTaxClasses].sort() };
}

/** Export public/all CMS pages as portable JSON. */
export async function exportPagesJson(app: App, lang?: string): Promise<Record<string, unknown>[]> {
  const targetLang = lang || app.languages.def;
  const cm = cms(app);
  const out: Record<string, unknown>[] = [];
  const walk = async (parent: Node) => {
    for (const child of (await parent.children({ type: "p" })).values()) {
      out.push({
        id: child.id,
        parent_id: parent.id,
        title: await (await child.title()).lang(targetLang).get(),
        url: await child.urlSeo(targetLang),
        access: child.vs.access,
        online_start: child.vs.online_start,
      });
      await walk(child);
    }
  };
  await walk(await cm.node(1));
  return out;
}

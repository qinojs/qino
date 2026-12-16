import { hee, sql, unhee, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import { resolveEmbed } from "../cms.cont.wp.oembed/plugin.ts";
import { expand, fieldTaxonomies, matchesBlock, valueFields } from "../wp.acf/fields.ts";
import { fromMeta } from "../wp.acf/meta.ts";
import { definitions, setPageFields } from "../wp.acf/mod.ts";
import { upsertFileMeta } from "../wp.media/mod.ts";
import { setPagePassword } from "../wp.password/mod.ts";
import { assignTerm, ensureTerm, slugify } from "../wp.taxonomy/mod.ts";
import { upsertPageMeta } from "../wp.workflow/mod.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

type WxrComment = {
  origId: number;
  origParent: number;
  author: string;
  email: string;
  body: string;
  approved: boolean;
  created: number;
};

type WxrItem = {
  origId: number;
  origParent: number;
  title: string;
  slug: string;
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
  comments: WxrComment[];
  /** Polylang: the item's language and the group of its translations */
  lang: string;
  translations: string;
};

const stripCdata = (s: string) => s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").replaceAll("]]]]><![CDATA[>", "]]>").trim();

function tagValue(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xml.match(re);
  if (!m) return "";
  const raw = m[1].trim();
  return raw.startsWith("<![CDATA[") ? stripCdata(raw) : unhee(raw);
}

/** Milliseconds of a WordPress date: the `_gmt` fields are UTC without saying so. */
const parseTime = (gmt: string, fallback: string) => Date.parse(gmt ? gmt.replace(" ", "T") + "Z" : fallback);

/** Strip Gutenberg block comment delimiters (`<!-- wp:... -->`) while keeping clean HTML. */
function cleanGutenbergHtml(html: string): string {
  return html.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, "").trim();
}

/** `[caption]` (classic editor) as the figure WordPress renders it. */
export const captions = (html: string) => html.replace(/\[caption[^\]]*\]\s*((?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?)([\s\S]*?)\[\/caption\]/g,
  (_, img, text) => `<figure>${img}${text.trim() ? `<figcaption>${text.trim()}</figcaption>` : ""}</figure>`);

/** The first embed in it: a block (`wp:embed`, older `wp:core-embed/…`) or an `[embed]` shortcode. */
function findEmbed(html: string): { index: number; length: number; url: string } | undefined {
  const m = html.match(/<!--\s*wp:(embed|core-embed\/[\w-]+)\s*(\{[\s\S]*?\})?\s*-->[\s\S]*?<!--\s*\/wp:\1\s*-->|\[embed[^\]]*\]\s*(\S+?)\s*\[\/embed\]/);
  if (!m) return;
  let url = m[3] ?? "";
  try { url ||= String(JSON.parse(m[2] ?? "{}").url ?? ""); }
  catch { /* no attributes */ }
  return { index: m.index!, length: m[0].length, url };
}

/** What Yoast or Rank Math keep for search engines and shared links. A value with template variables
 *  (`%%title%% %%sep%% %%sitename%%`) is the plugin's default: Qino makes its own. */
function seoMeta(meta: Record<string, string>) {
  const own = (...keys: string[]) => keys.map((key) => meta[key]?.trim()).find((value) => value && !/%[\w-]+%/.test(value)) ?? "";
  return {
    title: own("_yoast_wpseo_title", "rank_math_title"),
    description: own("_yoast_wpseo_metadesc", "rank_math_description"),
    shareTitle: own("_yoast_wpseo_opengraph-title", "rank_math_facebook_title"),
    shareDescription: own("_yoast_wpseo_opengraph-description", "rank_math_facebook_description"),
    noindex: meta["_yoast_wpseo_meta-robots-noindex"] === "1" || /noindex/.test(meta.rank_math_robots ?? ""),
  };
}

/** Taxonomies WordPress and its plugins keep for themselves: the menu, the theme, Polylang's languages and
 *  translation groups, WooCommerce's product types and visibility. */
const bookkeeping = new Set(["nav_menu", "wp_theme", "wp_template_part_area", "language", "post_translations",
  "term_language", "term_translations", "product_type", "product_visibility"]);

/** Without what WooCommerce renders itself: its shortcodes and blocks (cart, checkout, my account). */
const withoutWoo = (html: string) => html
  .replace(/<!--\s*wp:(woocommerce\/[\w-]+)[^>]*?\/-->|<!--\s*wp:(woocommerce\/[\w-]+)[\s\S]*?<!--\s*\/wp:\2\s*-->/g, "")
  .replace(/\[woocommerce_\w+[^\]]*\]/g, "");

/** Extract `<wp:postmeta>` value for a given meta key inside an `<item>` block. */
function postMeta(block: string) {
  const pairs = [];
  const re = /<wp:postmeta>([\s\S]*?)<\/wp:postmeta>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) {
    const raw = m[1].match(/<wp:meta_value>([\s\S]*?)<\/wp:meta_value>/i)?.[1] ?? "";
    const value = raw.startsWith("<![CDATA[") ? raw.slice(9, -3).replaceAll("]]]]><![CDATA[>", "]]>") : unhee(raw);
    pairs.push([tagValue(m[1], "wp:meta_key"), value]);
  }
  return Object.fromEntries(pairs);
}

/** HTML of an Elementor layout (`_elementor_data`): its common widgets in document order, the
 *  sections and columns around them dropped. Unknown widgets are left out. */
export function elementorHtml(json: string): string {
  let tree: unknown;
  try { tree = JSON.parse(json); }
  catch { return ""; }
  const out: string[] = [];
  const walk = (els: unknown) => {
    if (!Array.isArray(els)) return;
    for (const el of els) {
      const s = el?.settings ?? {};
      switch (el?.elType === "widget" && el.widgetType) {
        case "heading": {
          const tag = /^h[1-6]$/.test(s.header_size) ? s.header_size : "h2";
          if (s.title) out.push(`<${tag}>${s.title}</${tag}>`);
          break;
        }
        case "text-editor": if (s.editor) out.push(s.editor); break;
        case "html": if (s.html) out.push(s.html); break;
        case "image": if (s.image?.url) out.push(`<p><img src="${hee(s.image.url)}" alt="${hee(s.image.alt ?? "")}"></p>`); break;
        case "button": if (s.text) out.push(`<p><a class=btn href="${hee(s.link?.url || "#")}">${hee(s.text)}</a></p>`); break;
        case "divider": out.push("<hr>"); break;
        case "video": if (s.youtube_url || s.vimeo_url) out.push(`<p><a href="${hee(s.youtube_url || s.vimeo_url)}">${hee(s.youtube_url || s.vimeo_url)}</a></p>`); break;
      }
      walk(el?.elements);
    }
  };
  walk(tree);
  return out.join("\n");
}

/** Menu entries (`nav_menu_item`) that point at a post or page, with their position. */
function parseWxrMenu(xml: string) {
  const out: { order: number; objectId: number }[] = [];
  for (const [, block] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    if (tagValue(block, "wp:post_type") !== "nav_menu_item") continue;
    const meta = postMeta(block);
    if (meta._menu_item_type !== "post_type") continue;
    out.push({ order: Number(tagValue(block, "wp:menu_order")) || 0, objectId: Number(meta._menu_item_object_id) || 0 });
  }
  return out.sort((a, b) => a.order - b.order);
}

type FormField = { name: string; type: string; required: boolean; label: string; options: string[]; autocomplete: string };

/** A Contact Form 7 template (`[text* your-name autocomplete:name]` …) as the fields of cms.cont.form.fields:
 *  the label is the text in front of a tag, choices are its quoted values. */
export function cf7Fields(template: string): { fields: FormField[]; submit: string } {
  const types: Record<string, string> = { text: "text", email: "email", url: "url", tel: "tel", number: "number", date: "date", textarea: "textarea", select: "select", radio: "radio", checkbox: "checkbox", acceptance: "checkbox", file: "file" };
  const fields: FormField[] = [];
  let submit = "", last = 0;
  for (const m of template.matchAll(/\[(\w+)(\*?)(?:\s+([\w-]+))?([^\]]*)\]([^[]*\[\/\1\])?/g)) {
    const [whole, tag, star, rawName, rest, enclosed] = m;
    const before = template.slice(last, m.index);
    last = m.index + whole.length;
    if (tag === "submit") { submit = rest.match(/"([^"]*)"/)?.[1] ?? rawName ?? ""; continue; }
    const type = types[tag];
    if (!type || !rawName) continue;
    const options = [...rest.matchAll(/"([^"]*)"/g)].map((o) => o[1]);
    const strip = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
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

/** Extract attachment items (`<wp:post_type>attachment</wp:post_type>`) from WXR XML. */
function parseWxrAttachments(xml: string) {
  const out = new Map<number, { url: string; title: string; alt: string; caption: string; description: string }>();
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml))) {
    const block = m[1];
    if (tagValue(block, "wp:post_type") !== "attachment") continue;
    const url = tagValue(block, "wp:attachment_url");
    const id = Number(tagValue(block, "wp:post_id")) || 0;
    if (!id || !/^https?:\/\//i.test(url) || !URL.canParse(url)) continue;
    out.set(id, {
      url, title: tagValue(block, "title"), alt: postMeta(block)._wp_attachment_image_alt ?? "",
      caption: tagValue(block, "excerpt:encoded"), description: tagValue(block, "content:encoded"),
    });
  }
  return out;
}

function parseWxrAuthors(xml: string): Map<string, { id: number; name: string }> {
  const out = new Map<string, { id: number; name: string }>();
  const re = /<wp:author>([\s\S]*?)<\/wp:author>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const b = m[1];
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
export function parseWxr(xml: string, types = new Set(["post", "page"])): WxrItem[] {
  const items: WxrItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml))) {
    const block = m[1];
    const type = tagValue(block, "wp:post_type") || "post";
    if (!types.has(type)) continue;
    const status = tagValue(block, "wp:status") || "draft";
    if (status === "trash" || status === "auto-draft") continue;

    const terms: WxrItem["terms"] = [];
    let lang = "", translations = "";
    const catRe = /<category\s+domain="([^"]+)"\s+nicename="([^"]+)"[^>]*>([\s\S]*?)<\/category>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = catRe.exec(block))) {
      if (cm[1] === "language") lang = cm[2];
      if (cm[1] === "post_translations") translations = cm[2];
      if (bookkeeping.has(cm[1])) continue;
      const domain = cm[1] === "post_tag" ? "tag" : cm[1];
      terms.push({ taxonomy: domain, slug: cm[2], name: stripCdata(cm[3].trim()) });
    }

    const comments: WxrComment[] = [];
    const comRe = /<wp:comment>([\s\S]*?)<\/wp:comment>/gi;
    let cmt: RegExpExecArray | null;
    while ((cmt = comRe.exec(block))) {
      const cb = cmt[1];
      const cType = tagValue(cb, "wp:comment_type");
      if (cType && cType !== "comment") continue; // skip pingbacks/trackbacks
      const body = tagValue(cb, "wp:comment_content");
      if (!body) continue;
      const cDate = parseTime(tagValue(cb, "wp:comment_date_gmt"), tagValue(cb, "wp:comment_date"));
      comments.push({
        origId: Number(tagValue(cb, "wp:comment_id")) || 0,
        origParent: Number(tagValue(cb, "wp:comment_parent")) || 0,
        author: tagValue(cb, "wp:comment_author") || "Guest",
        email: tagValue(cb, "wp:comment_author_email"),
        body,
        approved: tagValue(cb, "wp:comment_approved") === "1",
        created: Number.isFinite(cDate) ? Math.floor(cDate / 1000) : unixTime(),
      });
    }

    const parsedDate = parseTime(tagValue(block, "wp:post_date_gmt"), tagValue(block, "pubDate"));
    const meta = postMeta(block);
    // a page built with Elementor keeps its layout in postmeta, post_content is only a fallback
    const rawContent = meta._elementor_edit_mode === "builder" && meta._elementor_data
      ? elementorHtml(meta._elementor_data) || tagValue(block, "content:encoded")
      : tagValue(block, "content:encoded");
    items.push({
      origId: Number(tagValue(block, "wp:post_id")) || 0,
      origParent: Number(tagValue(block, "wp:post_parent")) || 0,
      title: tagValue(block, "title") || "Untitled",
      slug: tagValue(block, "wp:post_name"),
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
      comments,
      lang,
      translations,
    });
  }
  return items;
}

/** Import parsed WXR items under `parentPageId` in the given language. */
export async function importWxr(
  app: App,
  xml: string,
  { parentPageId = 1, lang, downloadMedia = false, userMapping = {} }: {
    parentPageId?: number; lang?: string; downloadMedia?: boolean; userMapping?: Record<string, string>;
  } = {},
): Promise<{ imported: number; products: number; comments: number; terms: number; media: number; pageIds: number[]; missingPages: number[]; missingMedia: number[]; missingUsers: number[] }> {
  const acf = app.modules.get("wp.acf");
  const defs = acf ? await definitions(app) : [];
  const groups = expand(defs);
  const users = new Map<number, number>();
  const mapping = Object.entries(userMapping).filter(([id, name]) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && name.trim());
  if (mapping.length) {
    const logins = [...new Set(mapping.map(([, name]) => name.trim()))];
    const rows = await app.db.query`SELECT id, username FROM usr WHERE active = ${true} AND username IN (${sql.join(logins.map(name => sql`${name}`), ", ")})`;
    const byName = new Map(rows.map(row => [String(row.username), Number(row.id)]));
    for (const [id, name] of mapping) {
      const target = byName.get(name.trim());
      if (target) users.set(Number(id), target);
    }
  }
  const types = new Set(["post", "page"]);
  for (const def of defs) if (def.active !== false && def.post_type) types.add(String(def.post_type));
  // WooCommerce products, where the site has a shop
  const shop = !!app.modules.get("cms.cont.shop.product");
  if (shop) types.add("product").add("product_variation");
  const isProduct = (item: WxrItem) => item.type === "product" || item.type === "product_variation";
  const authors = parseWxrAuthors(xml);
  const all = parseWxr(xml, types);
  const items = all.filter((item) => !isProduct(item));
  const blocks = new Map<Node, { assigned: typeof groups; data: Record<string, unknown> }>();
  const cm = cms(app);
  const parent = await cm.node(parentPageId);
  const targetLang = lang || app.languages.def;
  const hasComments = !!app.modules.get("wp.comments");
  const embeds = !!app.modules.get("cms.cont.wp.oembed");
  // Contact Form 7 templates, by id and by hash (the shortcode names either)
  const forms = new Map<string, string>();
  if (app.modules.get("cms.cont.form")) {
    for (const [, block] of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      if (tagValue(block, "wp:post_type") !== "wpcf7_contact_form") continue;
      const meta = postMeta(block);
      const template = meta._form || tagValue(block, "content:encoded");
      forms.set(tagValue(block, "wp:post_id"), template);
      if (meta._hash) forms.set(meta._hash, template);
    }
  }
  // the WordPress site title, unless the site has a name already
  const channel = xml.split("<item>", 1)[0];
  const siteName = tagValue(channel, "title");
  if (siteName && app.modules.get("identity") && !await app.settings.identity.name) await app.settings.identity.name(siteName);

  // Optional attachment download into Qino dbFiles (with URL rewrite map + featured image map).
  const urlRewrites = new Map<string, string>();
  const fileByOrigId = new Map<number, number>();
  let mediaCount = 0;
  if (downloadMedia) {
    for (const [origId, att] of parseWxrAttachments(xml)) {
      const stored = await app.dbFiles.add();
      try {
        await stored.replaceBy(new URL(att.url).href);
        if (!stored.vs?.size) throw new Error("Empty attachment");
      } catch {
        await stored.remove();
        continue;
      }
      await stored.setVs({ access: 1 });
      if (app.modules.get("wp.media")) {
        await upsertFileMeta(app, stored.id, {
          title: att.title.slice(0, 200), alt: att.alt.slice(0, 300), caption: att.caption, description: att.description,
        });
      }
      urlRewrites.set(att.url, await stored.url());
      fileByOrigId.set(origId, stored.id);
      mediaCount++;
    }
  }

  // Order parent items before their children so nested WordPress page trees survive import.
  const remaining = [...items];
  const ordered: WxrItem[] = [];
  const placed = new Set<number>([0]);
  while (remaining.length) {
    let progressed = false;
    for (let i = 0; i < remaining.length; ) {
      const it = remaining[i];
      if (!it.origParent || placed.has(it.origParent)) {
        ordered.push(it);
        if (it.origId) placed.add(it.origId);
        remaining.splice(i, 1);
        progressed = true;
      } else {
        i++;
      }
    }
    if (!progressed) {
      ordered.push(...remaining);
      break;
    }
  }

  const taxonomies = fieldTaxonomies(groups.flatMap(group => group.fields));
  const bySlug = new Map<string, number>();
  const terms = new Map<string, number>();
  if (taxonomies.size) {
    for (const [, kind, block] of xml.split("<item>", 1)[0].matchAll(/<wp:(category|tag|term)>([\s\S]*?)<\/wp:\1>/g)) {
      const id = Number(tagValue(block, "wp:term_id"));
      const tax = kind === "term" ? slugify(tagValue(block, "wp:term_taxonomy")) : kind;
      if (!taxonomies.has(tax) || !id) continue;
      const slug = tagValue(block, kind === "category" ? "wp:category_nicename" : "wp:" + kind + "_slug");
      if (!slug) continue;
      const name = tagValue(block, kind === "category" ? "wp:cat_name" : "wp:" + kind + "_name");
      const term = await ensureTerm(app, tax, name, { slug, description: tagValue(block, "wp:" + kind + "_description") });
      bySlug.set(tax + ":" + slugify(slug), term);
      terms.set(tax + ":" + id, term);
    }
  }
  // old links keep working: the address WordPress published leads to the imported node, unless the site uses it
  const base = tagValue(channel, "link").replace(/\/*$/, "/");
  const keepLink = async (item: WxrItem, node: Node) => {
    if (item.status !== "publish" || !base.startsWith("http") || !item.link.startsWith(base)) return;
    const request = item.link.slice(base.length);
    if (!request || request.includes("?")) return;
    const used = await app.db.one`SELECT 1 FROM page_redirect WHERE request = ${request} UNION ALL SELECT 1 FROM page_url WHERE url = ${request} LIMIT 1`;
    if (!used) await app.db.table("page_redirect").insert({ request, redirect: String(node.id) });
  };
  const empty: WxrItem[] = [];
  // Polylang: a translation is the same page in another language, its texts the same blocks
  const translated = new Map<string, Node>();
  const textsOf = new Map<Node, Node[]>();
  const pageByOrigId = new Map<number, Node>();
  const pageOf = new Map<WxrItem, Node>();
  const taken = new Map<Node, { url: string; holder: number }>();
  const pageIds: number[] = [];
  let commentCount = 0;
  let termCount = 0;

  for (const item of ordered) {
    const isPublishedOrFuture = item.status === "publish" || item.status === "future";
    const visible = isPublishedOrFuture && item.type !== "post";
    const targetParent = (item.origParent && pageByOrigId.get(item.origParent)) || parent;
    const lang = app.languages.all.includes(item.lang) ? item.lang : targetLang;
    const group = lang === item.lang && item.translations;
    const original = group ? translated.get(group) : undefined;
    const seo = seoMeta(item.meta);
    // a page WordPress leaves to a plugin (the shop, the posts page, the cart) is empty or only the plugin's
    // shortcode, with no blocks and no fields of its own (ACF refers to them by "field_…" keys): the site's page of that
    // title is it; one that only a plugin fills, Qino has no use for
    const fields = Object.values(item.meta).some((value) => value.startsWith("field_"));
    if (!original && item.type === "page" && !fields && !withoutWoo(item.rawContent).replace(/<!--\s*\/?wp:shortcode\s*-->/g, "").trim()) {
      const same = await titled(targetParent, item.title, lang);
      if (same) {
        if (group) translated.set(group, same);
        if (item.origId) pageByOrigId.set(item.origId, same);
        pageOf.set(item, same);
        await keepLink(item, same);
        continue;
      }
      if (item.rawContent.trim()) continue;
      empty.push(item);
    }
    const page = original ?? await targetParent.createChild({
      access: isPublishedOrFuture ? 1 : 0,
      visible,
      online_start: item.pubDate || 0,
      searchable: isPublishedOrFuture && !item.password && !seo.noindex,
    });
    if (group && !original) translated.set(group, page);
    if (item.origId) pageByOrigId.set(item.origId, page);
    if (!original) pageOf.set(item, page);
    await keepLink(item, page);
    if (item.password && !original) await setPagePassword(app, page.id, item.password);
    await page.title(lang, item.title);
    if (item.slug) {
      // an address the site uses already stays its own: the page keeps the generated one (unless it replaces its holder, below)
      const url = `${lang}/${item.slug}`;
      const holder = Number(await app.db.one`SELECT page_id FROM page_url WHERE url = ${url} AND page_id <> ${page.id}`);
      if (holder && lang === targetLang) taken.set(page, { url, holder });
      else if (!holder) await page.urlSet(lang, { url, custom: 1 }).catch(() => {});
    }
    if (seo.description || item.excerpt) await page.text("_description", lang, seo.description || item.excerpt);
    if (seo.title) await page.text("_title", lang, seo.title);
    if (seo.shareTitle) await page.text("_share_title", lang, seo.shareTitle);
    if (seo.shareDescription) await page.text("_share_description", lang, seo.shareDescription);
    if (!original && acf && item.type !== (visible ? "page" : "post")) await app.db.table("wp_acf_post").insert({ page_id: page.id, post_type: item.type });
    {
      const flex = await page.cont("main", "cms.cont.flexible");
      await flex.settings.__inited(true); // the flexible would add a starter of its own
      const parents = [{ node: flex, name: "" }];
      // the original's text blocks, in order; a translation fills them first
      const texts = textsOf.get(page) ?? textsOf.set(page, []).get(page)!;
      let next = 0;
      // the title on top, as WordPress themes show it; posts with their date and author
      const date = item.type === "post" && item.pubDate ? new Date(item.pubDate * 1000) : undefined;
      const author = item.author ? authors.get(item.author) : undefined;
      const authorName = author?.name || item.author;
      const byline = item.type === "post" ? [
        date ? `<time datetime="${date.toISOString()}">${hee(date.toLocaleDateString(lang, { dateStyle: "long" }))}</time>` : "",
        authorName ? hee(authorName) : "",
      ].filter(Boolean).join(" · ") : "";
      let heading = `<h1>${hee(item.title)}</h1>` + (byline ? `<p>${byline}</p>` : "");
      // a WXR of our own export carries that title already
      const own = new RegExp(`^\\s*${RegExp.escape(`<h1>${hee(item.title)}</h1>`)}(\\s*<p><time [^>]*>[^<]*</time>(?: · [^<]*)?</p>)?`);
      const addText = async (raw: string): Promise<void> => {
        // a Contact Form 7 shortcode becomes a form of its own, an embed (YouTube …) an embed block, between the texts around it
        const shortcode = forms.size ? raw.match(/\[contact-form-7\s[^\]]*?id="([^"]+)"[^\]]*\]/) : null;
        if (shortcode && forms.has(shortcode[1])) {
          await addText(raw.slice(0, shortcode.index));
          if (!original) await addForm(forms.get(shortcode[1])!);
          return addText(raw.slice(shortcode.index! + shortcode[0].length));
        }
        const embed = embeds ? findEmbed(raw) : undefined;
        if (embed) {
          await addText(raw.slice(0, embed.index));
          if (original) { /* the original has it */ }
          else if (resolveEmbed(embed.url)) {
            const block = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.wp.oembed");
            await block.settings.url(embed.url);
          }
          else if (/^https?:\/\//.test(embed.url)) await addText(`<p><a href="${hee(embed.url)}">${hee(embed.url)}</a></p>`);
          return addText(raw.slice(embed.index + embed.length));
        }
        let body = heading + captions(cleanGutenbergHtml(raw)).replace(heading ? own : /^$/, "");
        if (!body.replace(/<p>\s*<\/p>/g, "").trim()) return;
        heading = "";
        for (const [oldUrl, localUrl] of urlRewrites) body = body.replaceAll(oldUrl, localUrl);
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
      const addForm = async (template: string) => {
        const { fields: list, submit } = cf7Fields(template);
        const form = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.form");
        const fields = await form.cont("main", "cms.cont.form.fields");
        for (const f of list) {
          await fields.settings.fields[f.name]({ type: f.type, required: f.required, ...(f.autocomplete && { autocomplete: f.autocomplete }) });
          await fields.text(f.name + "_title", lang, f.label);
          if (f.options.length) await fields.text(f.name + "_options", lang, f.options.join("\n"));
        }
        await fields.settings.field_order(list.map((f) => f.name).join(","));
        if (submit) await form.text("button_submit", lang, submit);
      };
      let pos = 0;
      if (!original && groups.length && app.modules.get("cms.cont.wp.acf")) {
        const comments = /<!--\s*(\/?)wp:(acf\/[\w-]+)\s*({(?:(?!-->)[\s\S])*?})?\s*(\/?)-->/g;
        for (const match of item.rawContent.matchAll(comments)) {
          const [, close, name, json, single] = match;
          if (close) {
            if (parents.at(-1)!.name !== name) continue;
            await addText(item.rawContent.slice(pos, match.index));
            parents.pop();
            pos = match.index + match[0].length;
            continue;
          }
          const assigned = groups.filter(g => matchesBlock(g, name, item.type));
          if (!assigned.length) continue;
          let parsed;
          try { parsed = JSON.parse(json || "{}"); }
          catch { continue; }
          const { data, ...attrs } = parsed;
          const usePostMeta = parents.length === 1 && !Object.keys(data ?? {}).length &&
            assigned.some(g => valueFields(g.fields).some(f => f.name && item.meta["_" + f.name] === f.key));
          attrs.name = name;
          await addText(item.rawContent.slice(pos, match.index));
          const block = single ? attrs : { blockName: name, attrs };
          const cont = await parents.at(-1)!.node.createCont({
            module: "cms.cont.wp.acf",
            settings: { group: assigned[0].key, block: JSON.stringify(block), usePostMeta },
          });
          if (!single) parents.push({ node: cont, name });
          if (!usePostMeta) blocks.set(cont, { assigned, data: data ?? {} });
          pos = match.index + match[0].length;
        }
      }
      await addText(item.rawContent.slice(pos));
    }
    const thumbFileId = item.thumbnailId ? fileByOrigId.get(item.thumbnailId) : undefined;
    if (thumbFileId && !original) {
      await app.db.table("page_file").insert({ page_id: page.id, name: "img", file_id: thumbFileId });
    }
    const authorId = item.author ? users.get(authors.get(item.author)?.id ?? 0) : undefined;
    if (item.sticky || authorId) {
      await upsertPageMeta(app, page.id, { ...(item.sticky ? { sticky: true } : {}), ...(authorId ? { authorId } : {}) });
    }
    for (const term of item.terms) {
      const key = slugify(term.taxonomy) + ":" + slugify(term.slug);
      const termId = bySlug.get(key) ?? await ensureTerm(app, term.taxonomy, term.name, { slug: term.slug });
      bySlug.set(key, termId);
      await assignTerm(app, page.id, termId);
      termCount++;
    }
    if (hasComments && item.comments.length) {
      const idMap = new Map<number, number>();
      for (const c of item.comments) {
        const parentId = c.origParent ? (idMap.get(c.origParent) ?? 0) : 0;
        const newId = Number(await app.db.table("wp_comment").insert({
          page_id: page.id,
          parent_id: parentId,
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
      const flex = await page.cont("main", "cms.cont.flexible");
      if (app.modules.get("cms.cont.wp.comments") && ![...(await flex.conts()).values()].some((c) => c.vs.module === "cms.cont.wp.comments")) {
        await flex.createCont({ module: "cms.cont.wp.comments" });
      }
    }
    if (!original) pageIds.push(page.id);
  }
  // the WordPress menu: what it lists is shown in the navigation, in its order; the rest is not
  const menu = parseWxrMenu(xml).map((entry) => pageByOrigId.get(entry.objectId)).filter((page) => !!page);
  if (menu.length) {
    const inMenu = new Set(menu);
    for (const page of pageByOrigId.values()) if (page.vs.visible && !inMenu.has(page) && pageIds.includes(page.id)) await page.set("visible", false);
    for (const page of inMenu) {
      await page.set("visible", true);
      await (await page.parent())?.insertBefore(page);
    }
    // a page the site had already under the same title (a starter's "Contact") would show twice: the imported
    // one takes its place, with its address and the redirects to it (the start page's among them)
    const byTitle = new Map(await Promise.all([...inMenu].map(async (page) => [String(await page.title(targetLang) ?? "").toLowerCase(), page] as const)));
    for (const sibling of (await parent.children({ type: "p" })).values()) {
      if (!sibling.vs.visible || inMenu.has(sibling) || pageIds.includes(sibling.id)) continue;
      const page = byTitle.get(String(await sibling.title(targetLang) ?? "").toLowerCase());
      if (!page) continue;
      await sibling.set("visible", false);
      await app.db.exec`UPDATE page_redirect SET redirect = ${String(page.id)} WHERE redirect = ${String(sibling.id)}`;
      const wanted = taken.get(page);
      if (wanted?.holder !== sibling.id) continue;
      await sibling.urlSet(targetLang, { url: "" });
      await page.urlSet(targetLang, { url: wanted.url, custom: 1 });
      await sibling.urlsGen(targetLang);
    }
  }
  // the posts page: WordPress names it in an option a WXR lacks; the site's blog, else the one page left empty
  const posts = [...pageOf].filter(([item, page]) => item.type === "post" && Number(page.vs.basis) === parent.id).map(([, page]) => page);
  const blog = ["cms.cont.wp.blog", "cms.cont.blog"].find((name) => app.modules.get(name));
  if (posts.length && blog) {
    const list = await cm.nodeByModule(blog);
    const home = list ? await list.page() : empty.length === 1 ? pageOf.get(empty[0]) : undefined;
    if (home && !list) await (await (await home.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", blog);
    if (home) for (const page of posts) await home.insertBefore(page);
  }
  const products = shop ? await importProducts(app, all.filter(isProduct), { parent, lang: targetLang, files: fileByOrigId, keepLink }) : 0;
  const missingPages = new Set<number>();
  const missingMedia = new Set<number>();
  const missingUsers = new Set<number>();
  if (groups.length) {
    const pages = new Map(Array.from(pageByOrigId, ([id, page]) => [id, page.id]));
    const ids = { pages, missingPages, users, missingUsers, terms, media: fileByOrigId, missingMedia };
    for (const [cont, block] of blocks) {
      for (const group of block.assigned) {
        const values = fromMeta(group.fields, block.data, "", { ...ids, block: true });
        if (Object.keys(values).length) await setPageFields(app, cont.id, group.key, values);
      }
    }
    for (const [item, page] of pageOf) {
      for (const group of groups) {
        const values = fromMeta(group.fields, item.meta, "", ids);
        if (Object.keys(values).length) await setPageFields(app, page.id, group.key, values);
      }
    }
  }
  return { imported: pageIds.length, products, comments: commentCount, terms: termCount, media: mediaCount, pageIds, missingPages: [...missingPages], missingMedia: [...missingMedia], missingUsers: [...missingUsers] };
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
async function importProducts(app: App, items: WxrItem[], { parent, lang, files, keepLink }: {
  parent: Node; lang: string; files: Map<number, number>; keepLink: (item: WxrItem, node: Node) => Promise<void>;
}) {
  if (!items.some((item) => item.type === "product")) return 0;
  let list = await cms(app).nodeByModule("cms.cont.shop.category");
  if (!list) {
    const page = await titled(parent, "Shop", lang) ?? await parent.createChild({ access: 1, visible: true, searchable: true });
    if (!await page.title(lang)) await page.title(lang, "Shop");
    list = await (await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.category");
  }
  const stock = !!app.modules.get("cms.shop.stock");
  const num = (v?: string) => Number(v) || 0;
  // the price in force (a sale's while it lasts), in minor units
  const price = (meta: Record<string, string>) => Math.round(num(meta._price || meta._regular_price) * 100);
  const sizes = (meta: Record<string, string>) => ({
    weight: num(meta._weight) * 1000, length: num(meta._length) * 10, width: num(meta._width) * 10, height: num(meta._height) * 10,
    sku: meta._sku ?? "", gtin: meta._global_unique_id ?? "",
    ...(stock && meta._manage_stock === "yes" && { stock: num(meta._stock) }),
  });
  const byOrigId = new Map<number, Node>();
  let count = 0;
  for (const item of items) {
    if (item.type !== "product") continue;
    const node = await list.createCont({ module: "cms.cont.shop.product", visible: item.status === "publish" });
    await node.title(lang, item.title);
    const text = [item.excerpt, item.content].map((html) => cleanGutenbergHtml(withoutWoo(html))).filter(Boolean).join("\n");
    if (text) await node.text("main", lang, text);
    await app.db.table("shop_product").ensure({ id: node.id, price: price(item.meta), ...sizes(item.meta) });
    const file = files.get(item.thumbnailId);
    if (file) await app.db.table("page_file").insert({ page_id: node.id, name: "img", file_id: file });
    // its categories and tags
    for (const term of item.terms) {
      if (term.taxonomy !== "product_cat" && term.taxonomy !== "product_tag") continue;
      await assignTerm(app, node.id, await ensureTerm(app, term.taxonomy, term.name, { slug: term.slug }));
    }
    await keepLink(item, node);
    byOrigId.set(item.origId, node);
    count++;
  }
  const sort = new Map<Node, number>();
  for (const item of items) {
    const node = item.type === "product_variation" ? byOrigId.get(item.origParent) : undefined;
    if (!node) continue;
    const n = (sort.get(node) ?? 0) + 1;
    sort.set(node, n);
    const id = await app.db.table("shop_variant").insert({ product_id: node.id, sort: n, ...sizes(item.meta), price: price(item.meta) || null });
    // its name: the values it was chosen by ("Blue, L"), else WordPress' "T-Shirt - Blue, L" without the product
    const values = Object.entries(item.meta).filter(([key, value]) => key.startsWith("attribute_") && value).map(([, value]) => value);
    const name = values.length ? values.join(", ") : item.title.replace(/^.*? - /, "");
    await node.text(`variant_${id}`, lang, name);
  }
  return count;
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
        title: String(await (await child.title()).lang(targetLang).get()),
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

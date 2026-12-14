import { sql, unhee, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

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
  terms: { taxonomy: string; slug: string; name: string }[];
  comments: WxrComment[];
};

const stripCdata = (s: string) => s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").replaceAll("]]]]><![CDATA[>", "]]>").trim();

function tagValue(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xml.match(re);
  if (!m) return "";
  const raw = m[1].trim();
  return raw.startsWith("<![CDATA[") ? stripCdata(raw) : unhee(raw);
}

/** Strip Gutenberg block comment delimiters (`<!-- wp:... -->`) while keeping clean HTML. */
function cleanGutenbergHtml(html: string): string {
  return html.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, "").trim();
}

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
    const catRe = /<category\s+domain="([^"]+)"\s+nicename="([^"]+)"[^>]*>([\s\S]*?)<\/category>/gi;
    let cm: RegExpExecArray | null;
    while ((cm = catRe.exec(block))) {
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
      const cDate = Date.parse(tagValue(cb, "wp:comment_date_gmt") || tagValue(cb, "wp:comment_date"));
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

    const dateStr = tagValue(block, "wp:post_date_gmt") || tagValue(block, "pubDate");
    const parsedDate = Date.parse(dateStr);
    const meta = postMeta(block);
    const rawContent = tagValue(block, "content:encoded");
    items.push({
      origId: Number(tagValue(block, "wp:post_id")) || 0,
      origParent: Number(tagValue(block, "wp:post_parent")) || 0,
      title: tagValue(block, "title") || "Untitled",
      slug: tagValue(block, "wp:post_name"),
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
      terms,
      comments,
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
): Promise<{ imported: number; comments: number; terms: number; media: number; pageIds: number[]; missingPages: number[]; missingMedia: number[]; missingUsers: number[] }> {
  const acf = app.modules.get("wp.acf");
  const defs = acf ? await definitions(app) : [];
  const groups = expand(defs);
  const users = new Map<number, number>();
  const mapping = Object.entries(userMapping).filter(([id, name]) => /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && name.trim());
  if (groups.length && mapping.length) {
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
  const items = parseWxr(xml, types);
  const blocks = new Map<Node, { assigned: typeof groups; data: Record<string, unknown> }>();
  const cm = cms(app);
  const parent = await cm.node(parentPageId);
  const targetLang = lang || app.languages.def;
  const hasComments = !!app.modules.get("wp.comments");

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
  const pageByOrigId = new Map<number, Node>();
  const pageIds: number[] = [];
  let commentCount = 0;
  let termCount = 0;

  for (const item of ordered) {
    const isPublishedOrFuture = item.status === "publish" || item.status === "future";
    const visible = isPublishedOrFuture && item.type !== "post";
    const targetParent = (item.origParent && pageByOrigId.get(item.origParent)) || parent;
    const page = await targetParent.createChild({
      access: isPublishedOrFuture ? 1 : 0,
      visible,
      online_start: item.pubDate || 0,
      searchable: isPublishedOrFuture && !item.password,
    });
    if (item.origId) pageByOrigId.set(item.origId, page);
    if (item.password) await setPagePassword(app, page.id, item.password);
    await page.title(targetLang, item.title);
    if (item.slug) {
      await page.urlSet(targetLang, { url: `${targetLang}/${item.slug}`, custom: 1 }).catch(() => {});
    }
    if (item.excerpt) await page.text("_description", targetLang, item.excerpt);
    if (acf && item.type !== (visible ? "page" : "post")) await app.db.table("wp_acf_post").insert({ page_id: page.id, post_type: item.type });
    if (item.content || groups.length && item.rawContent.includes("wp:acf/")) {
      const flex = await page.cont("main", "cms.cont.flexible");
      const parents = [{ node: flex, name: "" }];
      const addText = async (raw: string) => {
        let body = cleanGutenbergHtml(raw);
        if (!body) return;
        for (const [oldUrl, localUrl] of urlRewrites) body = body.replaceAll(oldUrl, localUrl);
        const textBlock = await parents.at(-1)!.node.createCont({ module: "cms.cont.text" });
        await textBlock.text("main", targetLang, body);
      };
      let pos = 0;
      if (groups.length && app.modules.get("cms.cont.wp.acf")) {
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
    if (thumbFileId) {
      await app.db.table("page_file").insert({ page_id: page.id, name: "img", file_id: thumbFileId });
    }
    if (item.sticky) await upsertPageMeta(app, page.id, { sticky: true });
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
      if (app.modules.get("cms.cont.wp.comments")) {
        const flex = await page.cont("main", "cms.cont.flexible");
        await flex.createCont({ module: "cms.cont.wp.comments" });
      }
    }
    pageIds.push(page.id);
  }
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
    for (const [i, item] of ordered.entries()) {
      for (const group of groups) {
        const values = fromMeta(group.fields, item.meta, "", ids);
        if (Object.keys(values).length) await setPageFields(app, pageIds[i], group.key, values);
      }
    }
  }
  return { imported: pageIds.length, comments: commentCount, terms: termCount, media: mediaCount, pageIds, missingPages: [...missingPages], missingMedia: [...missingMedia], missingUsers: [...missingUsers] };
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

import { unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import { setPagePassword } from "../wp.password/plugin.ts";
import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";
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
  content: string;
  excerpt: string;
  pubDate: number;
  terms: { taxonomy: string; slug: string; name: string }[];
  comments: WxrComment[];
};

const stripCdata = (s: string) => s.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").trim();

const decodeXml = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function tagValue(xml: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = xml.match(re);
  if (!m) return "";
  const raw = m[1].trim();
  return raw.startsWith("<![CDATA[") ? stripCdata(raw) : decodeXml(raw);
}

/** Strip Gutenberg block comment delimiters (`<!-- wp:... -->`) while keeping clean HTML. */
function cleanGutenbergHtml(html: string): string {
  return html.replace(/<!--\s*\/?wp:[\s\S]*?-->/g, "").trim();
}

/** Parse a WordPress WXR XML export into structured post/page items (including terms, sticky flag, and threaded comments). */
export function parseWxr(xml: string): WxrItem[] {
  const items: WxrItem[] = [];
  const itemRe = /<item>([\s\S]*?)<\/item>/gi;
  let m: RegExpExecArray | null;
  while ((m = itemRe.exec(xml))) {
    const block = m[1];
    const type = tagValue(block, "wp:post_type") || "post";
    if (type !== "post" && type !== "page") continue;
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
    items.push({
      origId: Number(tagValue(block, "wp:post_id")) || 0,
      origParent: Number(tagValue(block, "wp:post_parent")) || 0,
      title: tagValue(block, "title") || "Untitled",
      slug: tagValue(block, "wp:post_name"),
      type,
      status,
      sticky: tagValue(block, "wp:is_sticky") === "1",
      password: tagValue(block, "wp:post_password"),
      content: cleanGutenbergHtml(tagValue(block, "content:encoded")),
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
  { parentPageId = 1, lang }: { parentPageId?: number; lang?: string } = {},
): Promise<{ imported: number; comments: number; terms: number; pageIds: number[] }> {
  const items = parseWxr(xml);
  const cm = cms(app);
  const parent = await cm.node(parentPageId);
  const targetLang = lang || app.languages.all[0] || "en";
  const tables = new Set(await app.db.listTables());
  const hasMeta = tables.has("wp_page_meta");
  const hasComments = tables.has("wp_comment");
  const hasPasswords = tables.has("wp_page_password");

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

  const pageByOrigId = new Map<number, Node>();
  const pageIds: number[] = [];
  let commentCount = 0;
  let termCount = 0;

  for (const item of ordered) {
    const isPublishedOrFuture = item.status === "publish" || item.status === "future";
    const targetParent = (item.origParent && pageByOrigId.get(item.origParent)) || parent;
    const page = await targetParent.createChild({
      access: isPublishedOrFuture ? 1 : 0,
      visible: isPublishedOrFuture && item.type !== "post",
      online_start: item.pubDate || 0,
      searchable: isPublishedOrFuture && !item.password,
    });
    if (item.origId) pageByOrigId.set(item.origId, page);
    if (hasPasswords && item.password) {
      await setPagePassword(app, page.id, item.password);
    }
    await page.title(targetLang, item.title);
    if (item.slug) {
      await page.urlSet(targetLang, { url: `${targetLang}/${item.slug}`, custom: 1 }).catch(() => {});
    }
    if (item.excerpt) {
      await (await page.text("_description")).lang(targetLang).set(item.excerpt);
    }
    if (item.content) {
      const flex = await page.cont("main", "cms.cont.flexible");
      const textBlock = await flex.createCont({ module: "cms.cont.text" });
      await (await textBlock.text("main")).lang(targetLang).set(item.content);
    }
    if (hasMeta && item.sticky) await upsertPageMeta(app, page.id, { sticky: true });
    for (const term of item.terms) {
      const termId = await ensureTerm(app, term.taxonomy, term.name, { slug: term.slug });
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
  return { imported: pageIds.length, comments: commentCount, terms: termCount, pageIds };
}

/** Export public/all CMS pages as portable JSON. */
export async function exportPagesJson(app: App, lang?: string): Promise<Record<string, unknown>[]> {
  const targetLang = lang || app.languages.all[0] || "en";
  const cm = cms(app);
  const out: Record<string, unknown>[] = [];
  const walk = async (parentId: number) => {
    const parent = await cm.node(parentId);
    for (const child of (await parent.children({ type: "p" })).values()) {
      out.push({
        id: child.id,
        parent_id: parentId,
        title: String(await (await child.title()).lang(targetLang).get()),
        url: await child.urlSeo(targetLang),
        access: child.vs.access,
        online_start: child.vs.online_start,
      });
      await walk(child.id);
    }
  };
  await walk(1);
  return out;
}

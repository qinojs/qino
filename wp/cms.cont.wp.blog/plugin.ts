import { hee, html, Output, sql, unixTime } from "@qino/qino";
import { cms as cmsOf, cmsCtx } from "@qino/qino/cms";
import { cms_image } from "@qino/qino/cms.image";
import { fit, text as seoText } from "@qino/qino/cms.seo";
import { jsonLd } from "@qino/qino/seo";
import { el } from "@qino/qino/u2";

import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";
import { publicAuthorName } from "../wp.workflow/mod.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    perPage: { type: "integer", default: 10, minimum: 1, maximum: 50, description: "Posts per page." },
    layout: { type: "string", enum: ["list", "grid"], default: "list", description: "Post list or responsive magazine card grid." },
    showReadingTime: { type: "boolean", default: true, description: "Estimate and display reading time." },
    showFilters: { type: "boolean", default: true, description: "Show category/tag filter bar above the post list." },
  },
};

function readingMinutes(plain: string): number {
  const words = plain.trim().split(/\s+/).length;
  return Math.max(1, Math.round(words / 200));
}

type TermBadge = { id: number; taxonomy: string; slug: string; name: string };

async function collectPosts(node: Node, publicOnly: boolean, filters: { cat?: string; tag?: string; author?: number; year?: number; month?: number; q?: string }) {
  const { db } = node.app;
  const page = await node.page();
  const children = await page.children({ type: "p" });
  const menu = node.settings.__menuPosts<Record<number, number>>() ?? {};
  const extra = Object.keys(menu).map(Number).filter(id => !children.has(id));
  const ids = [...children.keys(), ...extra];
  if (!ids.length) return { posts: [], categories: [] };

  // Load submenu posts with their metadata in the same round trip as the direct children.
  const [metaRows, termRows] = await Promise.all([
    extra.length
      ? db.query`SELECT p.*, p.id AS page_id, m.author_id, m.sticky, m.updated_at FROM page p
          LEFT JOIN wp_page_meta m ON m.page_id = p.id WHERE p.type = 'p' AND ${sql.in("p.id", ids)}`
      : db.query`SELECT page_id, author_id, sticky, updated_at FROM wp_page_meta WHERE ${sql.in("page_id", ids)}`,
    db.query`SELECT tn.page_id, t.id, t.taxonomy, t.slug, t.name FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id
      WHERE ${sql.in("tn.page_id", ids)} ORDER BY t.taxonomy, t.sort, t.name`,
  ]);
  if (extra.length) for (const { page_id, author_id, sticky, updated_at, ...row } of metaRows) {
    const id = Number(page_id);
    if (menu[id] === Number(row.basis)) children.set(id, await node.cms.node(id, row));
  }
  const authorIds = new Set(metaRows.map((r) => Number(r.author_id)).filter(Boolean));
  const userRows = authorIds.size ? await db.query`SELECT id, given_name, family_name, username FROM usr WHERE ${sql.in("id", authorIds)}` : [];

  const metas = new Map(metaRows.map((r) => [Number(r.page_id), r]));
  const users = new Map(userRows.map((u) => [Number(u.id), publicAuthorName(u)]));
  const termsByPage = new Map<number, TermBadge[]>();
  for (const tr of termRows) {
    termsByPage.getOrInsertComputed(Number(tr.page_id), () => []).push({
      id: Number(tr.id), taxonomy: String(tr.taxonomy), slug: String(tr.slug), name: String(tr.name),
    });
  }

  const catCounts = new Map<string, { slug: string; name: string; count: number }>();
  const evaluated = await Promise.all([...children.values()].map(async (child) => {
    if (publicOnly && (!await child.isPublic() || !await child.isOnline() || !await child.isReadable())) return null;
    if (!publicOnly && !await child.isReadable()) return null;

    const meta = metas.get(child.id);
    const authorId = Number(meta?.author_id ?? 0);
    const sticky = !!meta?.sticky;
    const created = Number(child.vs.online_start) || Number(meta?.updated_at) || 0;
    const terms = termsByPage.get(child.id) ?? [];

    for (const tm of terms)
      if (tm.taxonomy === "category") catCounts.getOrInsertComputed(tm.slug, () => ({ slug: tm.slug, name: tm.name, count: 0 })).count++;

    if (filters.cat && !terms.some((t) => t.taxonomy === "category" && t.slug === filters.cat)) return null;
    if (filters.tag && !terms.some((t) => t.taxonomy === "tag" && t.slug === filters.tag)) return null;
    if (filters.author && authorId !== filters.author) return null;
    if (filters.year) {
      if (!created) return null;
      const d = new Date(created * 1000);
      if (d.getUTCFullYear() !== filters.year) return null;
      if (filters.month && d.getUTCMonth() + 1 !== filters.month) return null;
    }

    const [titleObj, excerpt] = await Promise.all([child.showTitle(), seoText(child, "_description")]);
    const title = titleObj.plain() || `#${child.id}`;
    if (filters.q && !`${title} ${excerpt}`.toLowerCase().includes(filters.q)) return null;

    return {
      node: child,
      title,
      excerpt,
      created,
      sticky,
      authorId,
      authorName: users.get(authorId) ?? "",
      terms,
      draft: !publicOnly && !(await child.isPublic() && await child.isOnline()),
    };
  }));

  const out = evaluated.filter((x) => x !== null);

  // Sticky posts first, then newest date, then highest ID.
  out.sort((a, b) => Number(b.sticky) - Number(a.sticky) || b.created - a.created || b.node.id - a.node.id);
  const categories = [...catCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { posts: out, categories };
}

const blogParentsCache = new WeakMap<App, Promise<Set<number>>>();

function getBlogParentIds(app: App): Promise<Set<number>> {
  return blogParentsCache.getOrInsertComputed(app, () => loadBlogParentIds(app).catch((e) => { blogParentsCache.delete(app); throw e; }));
}

async function loadBlogParentIds(app: App): Promise<Set<number>> {
  const cm = cmsOf(app);
  const ids = await app.db.col<number>`SELECT id FROM page WHERE module = ${"cms.cont.wp.blog"}`;
  const pageIds = await Promise.all(ids.map(async (id) => (await (await cm.node(id)).page()).id));
  return new Set(pageIds.filter((id) => id > 0));
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  for (const ev of ["table:insert-after", "table:update-after", "table:delete-after"] as const)
    app.db.on(ev, (e) => { if (e.table.name === "page") blogParentsCache.delete(app); }, { signal });

  // Emit BlogPosting JSON-LD automatically on child pages of any cms.cont.wp.blog page.
  cmsOf(app).on("page:render-after", async ({ ctx }) => {
    const page = await cmsCtx(ctx).mainNode.page();
    if (!page.exists() || !page.vs.searchable) return;
    const parentId = Number(page.vs.basis ?? 0);
    if (!parentId || !(await getBlogParentIds(app)).has(parentId)) return;

    const root = await app.url().catch(() => ctx.req.url.origin + ctx.req.appUrl);
    const [titleObj, desc, seoUrl, img] = await Promise.all([
      page.showTitle(),
      seoText(page, "_description"),
      page.urlSeo(ctx.lang),
      page.cms.image(page),
    ]);
    const post: Record<string, unknown> = {
      "@type": "BlogPosting",
      headline: titleObj.plain() || page.vs.name || `#${page.id}`,
      url: root + seoUrl,
    };
    if (desc) post.description = desc;
    if (Number(page.vs.online_start) > 0) post.datePublished = new Date(Number(page.vs.online_start) * 1000).toISOString();
    if (img) post.image = new URL(await img.url(), root).href;
    jsonLd(ctx, post);
  }, { signal });

  // Serve JSON Feed 1.1 (?wp_feed=json&wp_blog=<nodeId>) or RSS 2.0 (?wp_feed=rss&wp_blog=<nodeId>).
  app.on("route", async ({ ctx }) => {
    const format = ctx.req.query.wp_feed;
    const blogId = Number(ctx.req.query.wp_blog);
    if ((format !== "json" && format !== "rss") || !blogId) return;

    const node = await cmsOf(app).node(blogId);
    if (!node.exists() || node.vs.module !== "cms.cont.wp.blog" || !await node.isReadable()) return;
    const page = await node.page();
    const root = await app.url().catch(() => ctx.req.url.origin + ctx.req.appUrl);
    const title = (await page.showTitle()).plain() || "Blog";
    const { posts } = await collectPosts(node, true, {});

    if (format === "json") {
      const items = await Promise.all(posts.slice(0, 30).map(async (p) => ({
        id: String(p.node.id),
        url: root + await p.node.urlSeo(ctx.lang),
        title: p.title,
        summary: p.excerpt,
        date_published: p.created ? new Date(p.created * 1000).toISOString() : undefined,
        authors: p.authorName ? [{ name: p.authorName }] : undefined,
        tags: p.terms.map((t) => t.name),
      })));
      throw new Output(JSON.stringify({
        version: "https://jsonfeed.org/version/1.1",
        title,
        home_page_url: root + await page.urlSeo(ctx.lang),
        items,
      }, null, 2), {
        headers: { "Content-Type": "application/feed+json; charset=utf-8" },
      });
    }

    const rssItems = await Promise.all(posts.slice(0, 30).map(async (p) => {
      const link = root + await p.node.urlSeo(ctx.lang);
      return `<item><title>${hee(p.title)}</title><link>${hee(link)}</link><guid>${hee(link)}</guid>${p.excerpt ? `<description>${hee(p.excerpt)}</description>` : ""}${p.created ? `<pubDate>${new Date(p.created * 1000).toUTCString()}</pubDate>` : ""}</item>`;
    }));
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${hee(title)}</title><link>${hee(root)}</link><description>${hee(title)}</description>${rssItems.join("")}</channel></rss>`;
    throw new Output(xml, {
      headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
    });
  }, { signal });
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const t = node.app.t.in("cms.cont.wp.blog");
  const [page, edit] = await Promise.all([node.page(), node.edit()]);

  // Inline quick-create post for editors.
  if (edit && vars.wp_new_post && typeof vars.title === "string" && vars.title.trim()) {
    const post = await page.createChild({ access: 0, online_start: unixTime() });
    await post.title(ctx.lang, vars.title.trim());
    const flex = await post.cont("main", "cms.cont.flexible");
    await flex.createCont({ module: "cms.cont.text" });
    await flex.createCont({ module: "cms.cont.wp.comments" });
    const cat = String(vars.category ?? "").trim();
    if (cat) {
      const termId = await ensureTerm(node.app, "category", cat);
      await assignTerm(node.app, post.id, termId);
    }
    ctx.res.status = 303;
    ctx.res.headers.set("Location", await post.url());
    return html``;
  }

  const perPage = Math.max(1, Number(node.settings.perPage()) || 10);
  const layout = node.settings.layout() === "grid" ? "grid" : "list";
  const showReading = node.settings.showReadingTime() ?? true;
  const showFilters = node.settings.showFilters() ?? true;
  const query = ctx.req.query;
  const pageNo = Math.max(1, Number(query.wp_blog_page) | 0);

  const filters = {
    cat: query.wp_cat?.trim() || undefined,
    tag: query.wp_tag?.trim() || undefined,
    author: Number(query.wp_author) || undefined,
    year: Number(query.wp_year) || undefined,
    month: Number(query.wp_month) || undefined,
    q: query.wp_q?.trim().toLowerCase() || undefined,
  };

  // Expose JSON Feed & RSS discovery links in <head>.
  const basePath = ctx.req.url.pathname;
  ctx.res.html.link[`${basePath}?wp_feed=json&wp_blog=${node.id}`] = { rel: "alternate", type: "application/feed+json", title: "JSON Feed" };
  ctx.res.html.link[`${basePath}?wp_feed=rss&wp_blog=${node.id}`] = { rel: "alternate", type: "application/rss+xml", title: "RSS Feed" };

  const { posts: all, categories } = await collectPosts(node, !edit, filters);
  const totalPages = Math.max(1, Math.ceil(all.length / perPage));
  const curPage = Math.min(pageNo, totalPages);
  const slice = all.slice((curPage - 1) * perPage, curPage * perPage);

  // Archive links start from the page's own address (also ?cmspid=…), other filters dropped.
  const self = await page.url();
  const archive = (key: string, value: unknown) => {
    const url = new URL(self, ctx.req.url.origin);
    url.searchParams.set(key, String(value));
    return url.pathname + url.search;
  };

  const articles = await Promise.all(slice.map(async (p) => {
    const [url, file] = await Promise.all([p.node.url(), p.node.cms.image(p.node)]);
    const mins = showReading ? readingMinutes(`${p.title} ${p.excerpt}`) : 0;
    const badges = p.terms.map((term) =>
      html`<a class=-badge href="${archive(term.taxonomy === "tag" ? "wp_tag" : "wp_cat", term.slug)}">${term.name}</a>`
    );
    return html.async`<article class="wp-blog-post${p.sticky ? " -sticky" : ""}${file ? " -has-cover" : ""}">
      ${file ? html.async`<a class=-cover href="${url}">${cms_image(file, { alt: p.title, fit: fit(file) })}</a>` : ""}
      <div class=-body>
        ${p.sticky ? html.async`<span class=-pinned>${t`Pinned`}</span>` : ""}
        <h2><a href="${url}">${p.title}</a>${p.draft ? html.async` <small class=-draft>${t`Draft`}</small>` : ""}</h2>
        <div class=-meta>
          ${p.created ? el.time(p.created, { narrow: true }) : ""}
          ${p.authorName ? html` · <a href="${archive("wp_author", p.authorId)}">${p.authorName}</a>` : ""}
          ${mins ? html.async` · <span>${mins} ${t`min read`}</span>` : ""}
        </div>
        ${p.excerpt ? html`<p class=-excerpt>${p.excerpt}</p>` : ""}
        ${badges.length ? html`<div class=-terms>${badges}</div>` : ""}
      </div>
    </article>`;
  }));

  const activeFilters = (await Promise.all([
    filters.cat && t`Category`.then((l) => `${l}: ${filters.cat}`),
    filters.tag && t`Tag`.then((l) => `${l}: ${filters.tag}`),
    filters.author && t`Author`.then((l) => `${l} #${filters.author}`),
    filters.year && t`Date`.then((l) => `${l}: ${[filters.year, filters.month].filter(Boolean).join("-")}`),
    filters.q && t`Search`.then((l) => `${l}: "${filters.q}"`),
  ])).filter(Boolean);

  let archiveHeader = html``;
  if (filters.cat || filters.tag) {
    const tax = filters.cat ? "category" : "tag";
    const slug = filters.cat || filters.tag;
    const termRow = await node.app.db.row`SELECT name, description FROM wp_term WHERE taxonomy = ${tax} AND slug = ${slug}`.catch(() => null);
    if (termRow) {
      archiveHeader = html`<header class=-archive-head>
        <h1>${termRow.name} <small>(${all.length})</small></h1>
        ${termRow.description ? html`<p>${termRow.description}</p>` : ""}
      </header>`;
    }
  } else if (filters.author && all[0]?.authorName) { // only who has posts here: users are not public
    archiveHeader = html`<header class=-archive-head><h1>${all[0].authorName} <small>(${all.length})</small></h1></header>`;
  }

  const filterBar = showFilters ? html.async`<form method=get class=-filters>
    ${query.cmspid ? html`<input type=hidden name=cmspid value="${query.cmspid}">` : ""}
    <input type=search name=wp_q value="${query.wp_q}" placeholder="${t`Search posts`}…">
    ${categories.length ? html.async`<select name=wp_cat aria-label="${t`Category`}">
      <option value="">${t`All categories`}</option>
      ${categories.map((c) => html`<option value="${c.slug}"${filters.cat === c.slug ? " selected" : ""}>${c.name} (${c.count})</option>`)}
    </select>` : ""}
    <button>${t`Filter`}</button>
    ${activeFilters.length ? html.async`<span class=-active-filter>${activeFilters.join(" · ")} · <a href="${self}">${t`Clear`}</a></span>` : ""}
    <span class=-feeds>
      <a href="${basePath}?wp_feed=json&wp_blog=${node.id}">JSON Feed</a>
      <a href="${basePath}?wp_feed=rss&wp_blog=${node.id}">RSS</a>
    </span>
  </form>` : "";

  const newForm = edit ? html.async`<form method=post class=-new>${node.cms.formFields(node)}
    <input name=title required placeholder="${t`New post title`}">
    <input name=category placeholder="${t`Category (optional)`}">
    <button name=wp_new_post value=1>${t`New Post`}</button>
  </form>` : "";

  const pageHref = (n: number) => {
    const u = ctx.req.url.toURL();
    u.searchParams.set("wp_blog_page", String(n));
    return u.pathname + u.search;
  };

  return html.async`<div class="wp-blog u2-width -${layout}">
    ${newForm}
    ${archiveHeader}
    ${filterBar}
    <div class=-posts>${articles.length ? articles : html.async`<p>${t`No posts found.`}</p>`}</div>
    ${totalPages > 1 ? html.async`<nav class=-pager>
      <span>${curPage > 1 ? html.async`<a href="${pageHref(curPage - 1)}" rel=prev>← ${t`Newer`}</a>` : ""}</span>
      <small>${t`Page`} ${curPage} / ${totalPages} (${all.length})</small>
      <span>${curPage < totalPages ? html.async`<a href="${pageHref(curPage + 1)}" rel=next>${t`Older`} →</a>` : ""}</span>
    </nav>` : ""}
  </div>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};

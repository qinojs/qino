import { hee, html, Output, sql, unixTime } from "@qino/qino";
import { cms as cmsOf, cmsCtx } from "@qino/qino/cms";
import { cms_image } from "@qino/qino/cms.image";
import { fit, text as seoText } from "@qino/qino/cms.seo";
import { jsonLd } from "@qino/qino/seo";
import { el } from "@qino/qino/u2";

import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";

import type { App, Ctx, Row } from "@qino/qino";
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
  const words = plain.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

type TermBadge = { id: number; taxonomy: string; slug: string; name: string };

async function collectPosts(node: Node, publicOnly: boolean, filters: { cat?: string; tag?: string; author?: number; year?: number; month?: number; q?: string }) {
  const { db } = node.app;
  const page = await node.page();
  const children = [...(await page.children({ type: "p" })).values()];

  const ids = children.map((c) => c.id);
  const [metaRows, termRows] = await Promise.all([
    db.query<Row>`SELECT page_id, author_id, sticky, updated_at FROM wp_page_meta WHERE ${sql.in("page_id", ids)}`,
    db.query<Row>`SELECT tn.page_id, t.id, t.taxonomy, t.slug, t.name FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id
      WHERE ${sql.in("tn.page_id", ids)} ORDER BY t.taxonomy, t.sort, t.name`,
  ]);
  const userRows = await db.query<Row>`SELECT id, username FROM usr WHERE ${sql.in("id", new Set(metaRows.map((r) => Number(r.author_id))))}`;

  const metas = new Map(metaRows.map((r) => [Number(r.page_id), r]));
  const users = new Map(userRows.map((u) => [Number(u.id), String(u.username)]));
  const termsByPage = new Map<number, TermBadge[]>();
  for (const tr of termRows) {
    const pid = Number(tr.page_id);
    const list = termsByPage.get(pid) ?? [];
    list.push({ id: Number(tr.id), taxonomy: String(tr.taxonomy), slug: String(tr.slug), name: String(tr.name) });
    termsByPage.set(pid, list);
  }

  const catCounts = new Map<string, { slug: string; name: string; count: number }>();
  const evaluated = await Promise.all(children.map(async (child) => {
    if (publicOnly && (!child.vs.searchable || !await child.isPublic() || !await child.isOnline())) return null;
    if (!publicOnly && !await child.isReadable()) return null;

    const meta = metas.get(child.id);
    const authorId = Number(meta?.author_id ?? 0);
    const sticky = Boolean(meta?.sticky);
    const created = Number(child.vs.online_start) || Number(meta?.updated_at) || 0;
    const terms = termsByPage.get(child.id) ?? [];

    for (const tm of terms) {
      if (tm.taxonomy === "category") {
        const cur = catCounts.get(tm.slug) ?? { slug: tm.slug, name: tm.name, count: 0 };
        cur.count++;
        catCounts.set(tm.slug, cur);
      }
    }

    if (filters.cat && !terms.some((t) => t.taxonomy === "category" && t.slug === filters.cat)) return null;
    if (filters.tag && !terms.some((t) => t.taxonomy === "tag" && t.slug === filters.tag)) return null;
    if (filters.author && authorId !== filters.author) return null;
    if (filters.year && created) {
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
      draft: !publicOnly && !(child.vs.searchable && await child.isPublic() && await child.isOnline()),
    };
  }));

  const out = evaluated.filter((x): x is NonNullable<typeof x> => Boolean(x));

  // Sticky posts first, then newest date, then highest ID.
  out.sort((a, b) => Number(b.sticky) - Number(a.sticky) || b.created - a.created || b.node.id - a.node.id);
  const categories = [...catCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { posts: out, categories };
}

const blogParentsCache = new WeakMap<App, Set<number>>();

async function getBlogParentIds(app: App): Promise<Set<number>> {
  let set = blogParentsCache.get(app);
  if (set) return set;
  const cm = cmsOf(app);
  const rows = await app.db.query<{ id: number }>`SELECT id FROM page WHERE module = ${"cms.cont.wp.blog"}`;
  const pageIds = await Promise.all(rows.map(async (r) => (await (await cm.node(Number(r.id))).page()).id));
  set = new Set(pageIds.filter((id) => id > 0));
  blogParentsCache.set(app, set);
  return set;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const clearBlogs = (e: { table: { name: string } }) => {
    if (e.table.name === "page") blogParentsCache.delete(app);
  };
  app.db.on("table:insert-after", clearBlogs, { signal });
  app.db.on("table:update-after", clearBlogs, { signal });
  app.db.on("table:delete-after", clearBlogs, { signal });

  // Emit BlogPosting JSON-LD automatically on child pages of any cms.cont.wp.blog page.
  cmsOf(app).on("page:render-after", async ({ ctx }) => {
    const page = await cmsCtx(ctx).mainNode.page();
    if (!page.exists() || !page.vs.searchable) return;
    const parentId = Number(page.vs.basis ?? 0);
    if (!parentId || !(await getBlogParentIds(app)).has(parentId)) return;

    const origin = (await app.url().catch(() => ctx.req.url.origin + "/")).replace(/\/$/, "");
    const [titleObj, desc, seoUrl, img] = await Promise.all([
      page.showTitle(),
      seoText(page, "_description"),
      page.urlSeo(ctx.lang),
      page.cms.image(page),
    ]);
    const post: Record<string, unknown> = {
      "@type": "BlogPosting",
      headline: titleObj.plain() || page.vs.name || `#${page.id}`,
      url: origin + ctx.req.appUrl + seoUrl,
    };
    if (desc) post.description = desc;
    if (Number(page.vs.online_start) > 0) post.datePublished = new Date(Number(page.vs.online_start) * 1000).toISOString();
    if (img) post.image = origin + await img.url();
    jsonLd(ctx, post);
  }, { signal });

  // Serve JSON Feed 1.1 (?wp_feed=json&wp_blog=<nodeId>) or RSS 2.0 (?wp_feed=rss&wp_blog=<nodeId>).
  app.on("route", async ({ ctx }) => {
    const format = ctx.req.query.wp_feed;
    const blogId = Number(ctx.req.query.wp_blog);
    if ((format !== "json" && format !== "rss") || !blogId) return;

    const node = await cmsOf(app).node(blogId);
    if (!node.exists() || node.vs.module !== "cms.cont.wp.blog") return;
    const page = await node.page();
    const origin = (await app.url().catch(() => ctx.req.url.origin + "/")).replace(/\/$/, "");
    const title = (await page.showTitle()).plain() || "Blog";
    const { posts } = await collectPosts(node, true, {});

    if (format === "json") {
      const items = await Promise.all(posts.slice(0, 30).map(async (p) => ({
        id: String(p.node.id),
        url: origin + ctx.req.appUrl + await p.node.urlSeo(ctx.lang),
        title: p.title,
        summary: p.excerpt,
        date_published: p.created ? new Date(p.created * 1000).toISOString() : undefined,
        authors: p.authorName ? [{ name: p.authorName }] : undefined,
        tags: p.terms.map((t) => String(t.name)),
      })));
      throw new Output(JSON.stringify({
        version: "https://jsonfeed.org/version/1.1",
        title,
        home_page_url: origin + ctx.req.appUrl + await page.urlSeo(ctx.lang),
        items,
      }, null, 2), {
        status: 200,
        headers: { "Content-Type": "application/feed+json; charset=utf-8" },
      });
    }

    const rssItems = await Promise.all(posts.slice(0, 30).map(async (p) => {
      const link = origin + ctx.req.appUrl + await p.node.urlSeo(ctx.lang);
      return `<item><title>${hee(p.title)}</title><link>${hee(link)}</link><guid>${hee(link)}</guid>${p.excerpt ? `<description>${hee(p.excerpt)}</description>` : ""}${p.created ? `<pubDate>${new Date(p.created * 1000).toUTCString()}</pubDate>` : ""}</item>`;
    }));
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${hee(title)}</title><link>${hee(origin + "/")}</link>${rssItems.join("")}</channel></rss>`;
    throw new Output(xml, {
      status: 200,
      headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
    });
  }, { signal });
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const t = node.app.t.in("cms.cont.wp.blog");
  const page = await node.page();
  const edit = await node.edit();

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
  }

  const perPage = Math.max(1, Number(node.settings.perPage()) || 10);
  const layout = String(node.settings.layout() || "list") === "grid" ? "grid" : "list";
  const showReading = node.settings.showReadingTime() ?? true;
  const showFilters = node.settings.showFilters() ?? true;
  const pageNo = Math.max(1, Number(ctx.req.query.wp_blog_page) || 1);

  const filters = {
    cat: String(ctx.req.query.wp_cat ?? "").trim() || undefined,
    tag: String(ctx.req.query.wp_tag ?? "").trim() || undefined,
    author: Number(ctx.req.query.wp_author) || undefined,
    year: Number(ctx.req.query.wp_year) || undefined,
    month: Number(ctx.req.query.wp_month) || undefined,
    q: String(ctx.req.query.wp_q ?? "").trim().toLowerCase() || undefined,
  };

  // Expose JSON Feed & RSS discovery links in <head>.
  const basePath = ctx.req.url.pathname;
  ctx.res.html.link[`${basePath}?wp_feed=json&wp_blog=${node.id}`] = { rel: "alternate", type: "application/feed+json", title: "JSON Feed" };
  ctx.res.html.link[`${basePath}?wp_feed=rss&wp_blog=${node.id}`] = { rel: "alternate", type: "application/rss+xml", title: "RSS Feed" };

  const { posts: all, categories } = await collectPosts(node, !edit, filters);
  const totalPages = Math.max(1, Math.ceil(all.length / perPage));
  const curPage = Math.min(pageNo, totalPages);
  const slice = all.slice((curPage - 1) * perPage, curPage * perPage);
  const hasNext = curPage < totalPages;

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
      ${file ? html`<a class=-cover href="${url}">${cms_image(file, { alt: p.title, fit: fit(file) })}</a>` : ""}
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

  const activeFilters = [
    filters.cat && `Category: ${filters.cat}`,
    filters.tag && `Tag: ${filters.tag}`,
    filters.author && `Author #${filters.author}`,
    filters.q && `Search: "${filters.q}"`,
  ].filter(Boolean) as string[];

  let archiveHeader: ReturnType<typeof html> | "" = "";
  if (filters.cat || filters.tag) {
    const tax = filters.cat ? "category" : "tag";
    const slug = filters.cat || filters.tag || "";
    const termRow = await node.app.db.row`SELECT name, description FROM wp_term WHERE taxonomy = ${tax} AND slug = ${slug}`.catch(() => null);
    if (termRow) {
      archiveHeader = html`<header class=-archive-head>
        <h1>${termRow.name} <small>(${all.length})</small></h1>
        ${termRow.description ? html`<p>${termRow.description}</p>` : ""}
      </header>`;
    }
  } else if (filters.author) {
    const uRow = await node.app.db.row`SELECT username, given_name, family_name FROM usr WHERE id = ${filters.author}`.catch(() => null);
    if (uRow) {
      const full = `${uRow.given_name ?? ""} ${uRow.family_name ?? ""}`.trim() || String(uRow.username);
      archiveHeader = html`<header class=-archive-head><h1>${full} <small>(${all.length})</small></h1></header>`;
    }
  }

  const filterBar = showFilters ? html.async`<form method=get class=-filters>
    <input type=search name=wp_q value="${ctx.req.query.wp_q ?? ""}" placeholder="${t`Search posts`}…">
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
    const u = new URL(ctx.req.url.href);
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
      <span>${hasNext ? html.async`<a href="${pageHref(curPage + 1)}" rel=next>${t`Older`} →</a>` : ""}</span>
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

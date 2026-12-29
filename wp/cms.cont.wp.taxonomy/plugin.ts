import { html, sql } from "@qino/qino";
import { text as seoText } from "@qino/qino/cms.seo";
import { el } from "@qino/qino/u2";

import { assignTerm, ensureTerm, relatedPageIds, slugify, termsOfPage, unassignTerm } from "../wp.taxonomy/mod.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    mode: { type: "string", enum: ["page-terms", "archive", "cloud", "related"], default: "page-terms", description: "Display mode: current page terms, filtered archive, tag cloud, or related pages." },
    taxonomy: { type: "string", default: "category", description: "Taxonomy key (e.g. category, tag)." },
    archiveUrl: { type: "string", default: "", description: "Optional base URL of the archive page when linking terms." },
    limit: { type: "integer", default: 12, minimum: 1, maximum: 100, description: "Max items per page in archive or related mode." },
  },
};

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in("cms.cont.wp.taxonomy");
  const [page, edit] = await Promise.all([node.page(), node.edit()]);
  const mode = String(node.settings.mode() || "page-terms");
  const taxonomy = slugify(String(node.settings.taxonomy() || "category"));
  const archiveUrl = String(node.settings.archiveUrl() || "");
  const limit = Math.max(1, Number(node.settings.limit()) || 12);

  const query = ctx.req.query;
  const activeSlug = (query.wp_term ?? "").trim();
  const base = archiveUrl || ctx.req.url.pathname;
  const link = base + (base.includes("?") ? "&" : "?");
  const termHref = (slug: string) => `${link}wp_term=${encodeURIComponent(slug)}&wp_tax=${encodeURIComponent(taxonomy)}`;

  if (mode === "page-terms") {
    if (edit && vars.wp_add_term && typeof vars.term_name === "string" && vars.term_name.trim()) {
      const termId = await ensureTerm(node.app, taxonomy, vars.term_name.trim());
      await assignTerm(node.app, page.id, termId);
    }
    if (edit && vars.wp_remove_term) {
      await unassignTerm(node.app, page.id, Number(vars.wp_remove_term));
    }
    const terms = await termsOfPage(node.app, page.id, taxonomy);
    const fields = edit ? node.cms.formFields(node) : "";
    const items = terms.map((term) => html`<li>
      <a class=-chip href="${termHref(String(term.slug))}">${term.name}</a>
      ${edit ? html`<form method=post style="display:inline">${fields}<button name=wp_remove_term value="${term.id}" class=u2-unstyle aria-label="Remove">×</button></form>` : ""}
    </li>`);
    const form = edit ? html.async`<form method=post class=-add>${fields}
      <input name=term_name required placeholder="${t`Add term`}">
      <button name=wp_add_term value=1>+</button>
    </form>` : "";
    return html.async`<div class="wp-taxonomy-terms u2-width"><ul>${items}</ul>${form}</div>`;
  }

  if (mode === "cloud") {
    const showAll = query.wp_all_terms === "1";
    const pairs = await db.query`SELECT t.id, t.slug, t.name, tn.page_id
      FROM wp_term t JOIN wp_term_node tn ON tn.term_id = t.id
      WHERE t.taxonomy = ${taxonomy}`;
    const uniqueIds = [...new Set(pairs.map((r) => Number(r.page_id)))];
    const readable = new Set<number>();
    await Promise.all(uniqueIds.map(async (id) => {
      const p = await node.cms.node(id);
      if (p.exists() && await p.isReadable()) readable.add(id);
    }));
    const counts = new Map<number, { slug: string; name: string; count: number }>();
    for (const r of pairs) {
      if (!readable.has(Number(r.page_id))) continue;
      counts.getOrInsertComputed(Number(r.id), () => ({ slug: String(r.slug), name: String(r.name), count: 0 })).count++;
    }
    const rows = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const shown = showAll ? rows : rows.slice(0, 24);
    return html.async`<nav class="wp-taxonomy-cloud u2-width" aria-label="${t`Topics`}">
      <ul>
        <li><a class="-chip${!activeSlug ? " -active" : ""}" href="${base}">${t`All`}</a>
        ${shown.map((r) => html`<li><a class="-chip${activeSlug === r.slug ? " -active" : ""}" href="${termHref(r.slug)}">${r.name} <small>${r.count}</small></a>`)}
        ${!showAll && rows.length > 24 ? html.async`<li><a class="-chip -more" href="${link}wp_all_terms=1">+${rows.length - 24} ${t`more`}</a>` : ""}
      </ul>
    </nav>`;
  }

  if (mode === "related") {
    const ids = await relatedPageIds(node.app, page.id, limit);
    const items = (await Promise.all(ids.map(async (id) => {
      const p = await node.cms.node(id);
      if (!p.exists() || !await p.isReadable()) return;
      const [href, title] = await Promise.all([p.url(), p.showTitle()]);
      return html`<li><a href="${href}">${title.plain() || `#${p.id}`}</a>`;
    }))).filter(Boolean);
    return html.async`<section class="wp-taxonomy-related u2-width">
      ${items.length ? html`<ul>${items}</ul>` : edit ? html.async`<p><small>${t`No related pages yet.`}</small></p>` : ""}
    </section>`;
  }

  // Archive mode: filter pages by ?wp_term=<slug> (or show all pages in taxonomy), paginating after access checks.
  const activeTax = (query.wp_tax ?? taxonomy).trim() || taxonomy;
  const pageNo = Math.max(1, Number(query.wp_page) | 0);
  const offset = (pageNo - 1) * limit;
  const need = offset + limit + 1;
  const batchSize = Math.max(limit * 2, 32);

  const activeTerm = activeSlug
    ? await db.row`SELECT name, description FROM wp_term WHERE taxonomy = ${activeTax} AND slug = ${activeSlug}`
    : null;
  const readablePages: Node[] = [];
  for (let dbOffset = 0; readablePages.length < need; dbOffset += batchSize) {
    const batchIds = await db.col`SELECT DISTINCT tn.page_id FROM wp_term_node tn
      JOIN wp_term t ON t.id = tn.term_id
      WHERE t.taxonomy = ${activeTax}${activeSlug ? sql` AND t.slug = ${activeSlug}` : sql``}
      ORDER BY tn.page_id DESC LIMIT ${batchSize} OFFSET ${dbOffset}`;
    if (!batchIds.length) break;
    const nodes = await Promise.all(batchIds.map(async (pid) => {
      const p = await node.cms.node(Number(pid));
      return p.exists() && await p.isReadable() ? p : undefined;
    }));
    for (const p of nodes) if (p) readablePages.push(p);
    if (batchIds.length < batchSize) break;
  }

  const hasNext = readablePages.length > offset + limit;
  const articles = await Promise.all(readablePages.slice(offset, offset + limit).map(async (p) => {
    const [titleObj, url, excerpt] = await Promise.all([p.showTitle(), p.url(), seoText(p, "_description")]);
    const title = titleObj.plain() || `#${p.id}`;
    const created = Number(p.vs.online_start) || 0;
    return html`<article class=-card>
      <h3><a href="${url}">${title}</a></h3>
      ${created ? html`<div class=-meta>${el.time(created, { narrow: true })}</div>` : ""}
      ${excerpt ? html`<p class=-excerpt>${excerpt}</p>` : ""}
    </article>`;
  }));

  const pageHref = (n: number) => {
    const u = ctx.req.url.toURL();
    u.searchParams.set("wp_page", String(n));
    return u.pathname + u.search;
  };

  return html.async`<div class="wp-taxonomy-archive u2-width">
    ${activeTerm ? html`<header class=-head><h2>${activeTerm.name}</h2>${activeTerm.description ? html`<p>${activeTerm.description}</p>` : ""}</header>` : ""}
    <div class=-grid>${articles.length ? articles : html.async`<p>${t`No entries found.`}</p>`}</div>
    ${pageNo > 1 || hasNext ? html.async`<nav class=-pager>
      <span>${pageNo > 1 ? html.async`<a href="${pageHref(pageNo - 1)}" rel=prev>← ${t`Previous`}</a>` : ""}</span>
      <small>${t`Page`} ${pageNo}</small>
      <span>${hasNext ? html.async`<a href="${pageHref(pageNo + 1)}" rel=next>${t`Next`} →</a>` : ""}</span>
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

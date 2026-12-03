import { html } from "@qino/qino";

import { assignTerm, ensureTerm, relatedPageIds, termsOfPage, unassignTerm } from "../wp.taxonomy/mod.ts";

import type { Ctx, Row } from "@qino/qino";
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
  const { db, t } = node.app;
  const page = await node.page();
  const mode = String(node.settings.mode() || "page-terms");
  const taxonomy = String(node.settings.taxonomy() || "category");
  const archiveUrl = String(node.settings.archiveUrl() || "");
  const limit = Math.max(1, Number(node.settings.limit()) || 12);
  const edit = await node.edit();

  const termHref = (slug: string) => {
    const base = archiveUrl || ctx.req.url.pathname;
    return `${base}${base.includes("?") ? "&" : "?"}wp_term=${encodeURIComponent(slug)}&wp_tax=${encodeURIComponent(taxonomy)}`;
  };

  if (mode === "page-terms") {
    if (edit && vars.wp_add_term && typeof vars.term_name === "string" && vars.term_name.trim()) {
      const termId = await ensureTerm(node.app, taxonomy, vars.term_name.trim());
      await assignTerm(node.app, page.id, termId);
    }
    if (edit && vars.wp_remove_term) {
      await unassignTerm(node.app, page.id, Number(vars.wp_remove_term));
    }
    const terms = await termsOfPage(node.app, page.id, taxonomy);
    const items = terms.map((term) => html`<li>
      <a href="${termHref(String(term.slug))}">${term.name}</a>
      ${edit ? html`<form method=post style="display:inline">${node.cms.formFields(node)}<button name=wp_remove_term value="${term.id}" class=u2-unstyle aria-label="Remove">×</button></form>` : ""}
    </li>`);
    const form = edit ? html.async`<form method=post>${node.cms.formFields(node)}
      <input name=term_name required placeholder="${t`Add term`}">
      <button name=wp_add_term value=1>+</button>
    </form>` : "";
    return html.async`<div class="wp-taxonomy-terms u2-width"><ul>${items}</ul>${form}</div>`;
  }

  if (mode === "cloud") {
    const rows = await db.query<Row>`SELECT t.slug, t.name, COUNT(tn.page_id) AS count
      FROM wp_term t LEFT JOIN wp_term_node tn ON tn.term_id = t.id
      WHERE t.taxonomy = ${taxonomy}
      GROUP BY t.id ORDER BY count DESC, t.name`;
    return html`<nav class="wp-taxonomy-cloud u2-width"><ul>${rows.map((r) =>
      html`<li><a href="${termHref(String(r.slug))}">${r.name} <small>(${r.count})</small></a>`
    )}</ul></nav>`;
  }

  if (mode === "related") {
    const ids = await relatedPageIds(node.app, page.id, limit);
    const items = [];
    for (const id of ids) {
      const p = await node.cms.node(id);
      if (!p.exists() || !await p.isReadable()) continue;
      items.push(html`<li><a href="${await p.url()}">${(await p.showTitle()).plain() || `#${p.id}`}</a>`);
    }
    return html.async`<section class="wp-taxonomy-related u2-width">
      ${items.length ? html`<ul>${items}</ul>` : edit ? html.async`<p><small>${t`No related pages yet.`}</small></p>` : ""}
    </section>`;
  }

  // Archive mode: filter pages by ?wp_term=<slug> (or show all pages in taxonomy).
  const activeSlug = String(ctx.req.query.wp_term ?? "").trim();
  const activeTax = String(ctx.req.query.wp_tax ?? taxonomy).trim() || taxonomy;
  const pageNo = Math.max(1, Number(ctx.req.query.wp_page) || 1);
  const offset = (pageNo - 1) * limit;

  const rows = activeSlug
    ? await db.query<Row>`SELECT DISTINCT tn.page_id FROM wp_term_node tn
        JOIN wp_term t ON t.id = tn.term_id
        WHERE t.taxonomy = ${activeTax} AND t.slug = ${activeSlug}
        ORDER BY tn.page_id DESC LIMIT ${limit + 1} OFFSET ${offset}`
    : await db.query<Row>`SELECT DISTINCT tn.page_id FROM wp_term_node tn
        JOIN wp_term t ON t.id = tn.term_id
        WHERE t.taxonomy = ${activeTax}
        ORDER BY tn.page_id DESC LIMIT ${limit + 1} OFFSET ${offset}`;

  const hasNext = rows.length > limit;
  const articles = [];
  for (const r of rows.slice(0, limit)) {
    const p = await node.cms.node(Number(r.page_id));
    if (!p.exists() || !await p.isReadable()) continue;
    const title = (await p.showTitle()).plain() || `#${p.id}`;
    articles.push(html`<article><h3><a href="${await p.url()}">${title}</a></h3></article>`);
  }

  const pageHref = (n: number) => {
    const u = new URL(ctx.req.url.href);
    u.searchParams.set("wp_page", String(n));
    return u.pathname + u.search;
  };

  return html.async`<div class="wp-taxonomy-archive u2-width">
    ${activeSlug ? html`<h2>${activeSlug}</h2>` : ""}
    ${articles.length ? articles : html.async`<p>${t`No entries found.`}</p>`}
    ${pageNo > 1 || hasNext ? html.async`<nav>
      ${pageNo > 1 ? html.async`<a href="${pageHref(pageNo - 1)}" rel=prev>${t`Previous`}</a>` : ""}
      ${hasNext ? html.async`<a href="${pageHref(pageNo + 1)}" rel=next>${t`Next`}</a>` : ""}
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

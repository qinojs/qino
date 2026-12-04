import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";

import { ensureTerm, slugify } from "../wp.taxonomy/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Categories & Tags", de: "Kategorien & Tags" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

function orderHierarchical(terms: Row[]): { term: Row; depth: number }[] {
  const byParent = new Map<number, Row[]>();
  const ids = new Set(terms.map((t) => Number(t.id)));
  for (const t of terms) {
    const pid = Number(t.parent_id) || 0;
    const key = pid && ids.has(pid) && pid !== Number(t.id) ? pid : 0;
    const list = byParent.get(key) ?? [];
    list.push(t);
    byParent.set(key, list);
  }
  const out: { term: Row; depth: number }[] = [];
  const visit = (parentId: number, depth: number) => {
    for (const t of byParent.get(parentId) ?? []) {
      out.push({ term: t, depth });
      if (depth < 5) visit(Number(t.id), depth + 1);
    }
  };
  visit(0, 0);
  return out;
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in(name);
  let notice = "";

  if (vars.create_term && typeof vars.name === "string" && vars.name.trim()) {
    await ensureTerm(node.app, String(vars.taxonomy || "category"), vars.name.trim(), {
      slug: String(vars.slug || "").trim() || undefined,
      description: String(vars.description || "").trim(),
      parentId: Math.max(0, Number(vars.parent_id) || 0),
    });
    notice = `Added "${vars.name.trim()}".`;
  }
  if (vars.update_term) {
    const id = Number(vars.update_term);
    const newName = String(vars.edit_name ?? "").trim();
    const newSlug = slugify(String(vars.edit_slug || newName));
    const newDesc = String(vars.edit_description ?? "").trim();
    const newParent = Math.max(0, Number(vars.edit_parent_id) || 0);
    if (newName && newSlug && newParent !== id) {
      await db.exec`UPDATE wp_term SET name = ${newName}, slug = ${newSlug}, description = ${newDesc}, parent_id = ${newParent} WHERE id = ${id}`;
      notice = `Updated "${newName}".`;
    }
  }
  if (vars.delete_term) {
    const id = Number(vars.delete_term);
    await db.exec`UPDATE wp_term SET parent_id = ${0} WHERE parent_id = ${id}`;
    await db.exec`DELETE FROM wp_term_node WHERE term_id = ${id}`;
    await db.exec`DELETE FROM wp_term WHERE id = ${id}`;
    notice = `Deleted term #${id}.`;
  }

  const all = await db.query<Row>`SELECT t.*, (SELECT COUNT(*) FROM wp_term_node tn WHERE tn.term_id = t.id) AS count
    FROM wp_term t ORDER BY t.taxonomy, t.sort, t.name`;

  const taxFilter = String(ctx.req.query.tax ?? "all");
  const search = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const pageNo = Math.max(1, Number(ctx.req.query.p) || 1);
  const perPage = 30;

  const filtered = all.filter((r) => {
    if (taxFilter !== "all" && String(r.taxonomy) !== taxFilter) return false;
    if (search && !`${r.name ?? ""} ${r.slug ?? ""} ${r.description ?? ""}`.toLowerCase().includes(search)) return false;
    return true;
  });
  const ordered = orderHierarchical(filtered);
  const totalPages = Math.max(1, Math.ceil(ordered.length / perPage));
  const curPage = Math.min(pageNo, totalPages);
  const visible = ordered.slice((curPage - 1) * perPage, curPage * perPage);

  const blogNode = await cmsOf(node.app).nodeByModule("cms.cont.wp.blog").catch(() => undefined);
  const blogUrl = blogNode ? await (await blogNode.page()).url() : "";

  const catCount = all.filter((r) => r.taxonomy === "category").length;
  const tagCount = all.filter((r) => r.taxonomy === "tag").length;
  const categories = all.filter((r) => r.taxonomy === "category");

  const tabs = ([
    ["all", "All", all.length],
    ["category", "Categories", catCount],
    ["tag", "Tags", tagCount],
  ] as const).map(([key, label, n]) =>
    html`<a href="?tax=${key}${search ? `&q=${encodeURIComponent(search)}` : ""}" class="${taxFilter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const dialogs: ReturnType<typeof html.async>[] = [];
  const rows = visible.map(({ term, depth }) => {
    const tid = Number(term.id);
    const pid = Number(term.parent_id) || 0;
    const sameTaxParents = all.filter((other) => String(other.taxonomy) === String(term.taxonomy) && Number(other.id) !== tid);
    const dlgId = `wp-term-${tid}`;
    const countNum = Number(term.count || 0);
    const filterParam = term.taxonomy === "tag" ? "wp_tag" : "wp_cat";
    const countCell = blogUrl && countNum > 0 && (term.taxonomy === "category" || term.taxonomy === "tag")
      ? html`<a href="${blogUrl}?${filterParam}=${encodeURIComponent(String(term.slug))}" target=_blank>${countNum}</a>`
      : html`${countNum}`;

    dialogs.push(html.async`<dialog id="${dlgId}" class=wp-dialog closedby=any aria-labelledby="${dlgId}-t">
      <div class=wp-dialog-head>
        <h1 id="${dlgId}-t">${t`Edit`} · ${term.name}</h1>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </div>
      <div class=wp-dialog-body>
        <form method=post class=wp-form>${node.cms.formFields(node)}
          <div class=wp-grid-2>
            <label>${t`Name`} <input name=edit_name value="${term.name}" required autofocus></label>
            <label>${t`Slug`} <input name=edit_slug value="${term.slug}" required></label>
          </div>
          <label>${t`Parent`}
            <select name=edit_parent_id>
              <option value="0">— ${t`None`} —</option>
              ${sameTaxParents.map((p) => html`<option value="${p.id}"${Number(p.id) === pid ? " selected" : ""}>${p.name}</option>`)}
            </select>
          </label>
          <label>${t`Description`} <textarea name=edit_description rows=3>${term.description ?? ""}</textarea></label>
          <div class=wp-dialog-foot>
            <button type=button class=u2-unstyle command=close commandfor="${dlgId}">${t`Cancel`}</button>
            <button name=update_term value="${tid}">${t`Update`}</button>
          </div>
        </form>
      </div>
    </dialog>`);

    return html.async`<tr>
      <td>
        <b>${"— ".repeat(depth)}${term.name}</b>
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
          <button type=button class=u2-unstyle command=show-modal commandfor="${dlgId}">${t`Edit`}</button>
          <button name=delete_term value="${tid}" class="u2-unstyle -danger">Delete</button>
        </form>
      <td><span class=wp-pill>${term.taxonomy}</span>
      <td><small>${term.description || "—"}</small>
      <td><code>${term.slug}</code>
      <td>${countCell}
    </tr>`;
  });

  return html.async`<div class=wp-split>
    <div class="u2-card -side">
      <div class=-head>${t`Add New Term`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Taxonomy`} <input name=taxonomy value="${taxFilter === "tag" ? "tag" : "category"}" list=wp-tax-list required></label>
        <datalist id=wp-tax-list><option value=category><option value=tag></datalist>
        <label>${t`Name`} <input name=name required placeholder="e.g. Tutorials"></label>
        <label>${t`Slug`} <input name=slug placeholder="auto-generated"></label>
        <label>${t`Parent Category`}
          <select name=parent_id>
            <option value="0">— ${t`None`} —</option>
            ${categories.map((c) => html`<option value="${c.id}">${c.name}</option>`)}
          </select>
        </label>
        <label>${t`Description`} <textarea name=description rows=3 placeholder="Optional description"></textarea></label>
        <div class=wp-form-actions><button name=create_term value=1>${t`Add New Term`}</button></div>
      </form>
    </div>

    <div class="u2-card -main">
      <div class=-head>${t`Categories & Tags`}</div>
      <div class=wp-toolbar>
        <nav class=wp-tabs>${tabs}</nav>
        <form method=get>
          <input type=hidden name=tax value="${taxFilter}">
          <input type=search name=q value="${ctx.req.query.q ?? ""}" placeholder="${t`Search terms`}…">
          <button>${t`Search`}</button>
        </form>
      </div>
      <table class=u2-table>
        <thead><tr><th>${t`Name`}<th>${t`Taxonomy`}<th>${t`Description`}<th>${t`Slug`}<th>${t`Count`}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${totalPages > 1 ? html.async`<div class=wp-toolbar style="padding:.65rem 1rem;margin:0">
        <small>${t`Page`} ${curPage} / ${totalPages} (${ordered.length})</small>
        <div style="display:flex;gap:.5rem">
          ${curPage > 1 ? html`<a href="?tax=${taxFilter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage - 1}">← Previous</a>` : ""}
          ${curPage < totalPages ? html`<a href="?tax=${taxFilter}${search ? `&q=${encodeURIComponent(search)}` : ""}&p=${curPage + 1}">Next →</a>` : ""}
        </div>
      </div>` : ""}
      ${dialogs}
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const total = await app.db.one`SELECT count(*) FROM wp_term`;
  return html.async`<div class=-body><b>${Number(total)}</b> ${app.t`terms`}</div>`;
}

export const cms = { node: { render } };

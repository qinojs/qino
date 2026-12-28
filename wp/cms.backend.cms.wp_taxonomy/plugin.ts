import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { ensureTerm, slugify } from "../wp.taxonomy/mod.ts";
import { paginate, renderDialog, renderTabs } from "../wp.workflow/mod.ts";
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
  const ids = new Set(terms.map((t) => Number(t.id)));
  const byParent = Map.groupBy(terms, (t) => {
    const pid = Number(t.parent_id) || 0;
    return pid && ids.has(pid) && pid !== Number(t.id) ? pid : 0;
  });
  const out = new Map<Row, number>();
  const add = (t: Row, depth: number) => {
    if (out.has(t)) return;
    out.set(t, depth);
    for (const child of byParent.get(Number(t.id)) ?? []) add(child, depth + 1);
  };
  for (const t of byParent.get(0) ?? []) add(t, 0);
  for (const t of terms) add(t, 0); // parents in a circle: listed all the same, or nobody could undo it
  return [...out].map(([term, depth]) => ({ term, depth }));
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
      await db.table("wp_term").update(id, { name: newName, slug: newSlug, description: newDesc, parent_id: newParent });
      notice = `Updated "${newName}".`;
    }
  }
  if (vars.delete_term) {
    const id = Number(vars.delete_term);
    await db.exec`UPDATE wp_term SET parent_id = ${0} WHERE parent_id = ${id}`;
    await db.table("wp_term").delete(id); // cascades to wp_term_node
    notice = `Deleted term #${id}.`;
  }

  const [all, blogNode, url] = await Promise.all([
    db.query`SELECT t.*, (SELECT COUNT(*) FROM wp_term_node tn WHERE tn.term_id = t.id) AS count
      FROM wp_term t ORDER BY t.taxonomy, t.sort, t.name`,
    node.cms.nodeByModule("cms.cont.wp.blog").catch(() => undefined),
    node.page().then((p) => p.url()),
  ]);

  const query = ctx.req.query;
  const taxFilter = query.tax ?? "all";
  const search = (query.q ?? "").trim().toLowerCase();

  const filtered = all.filter((r) =>
    (taxFilter === "all" || String(r.taxonomy) === taxFilter) &&
    (!search || `${r.name ?? ""} ${r.slug ?? ""} ${r.description ?? ""}`.toLowerCase().includes(search))
  );
  const ordered = orderHierarchical(filtered);
  const { visible, pager } = paginate(ordered, query.p, 30);

  const blogUrl = blogNode ? await (await blogNode.page()).url() : "";

  const categories = all.filter((r) => r.taxonomy === "category");
  const tagCount = all.filter((r) => r.taxonomy === "tag").length;

  const link = (tax: string, p?: number) => backend.toUrl(url, { tax, ...search && { q: search }, ...p && { p } });
  const tabs = renderTabs(taxFilter, link, [
    ["all", "All", all.length],
    ["category", "Categories", categories.length],
    ["tag", "Tags", tagCount],
  ]);

  const byTax = Map.groupBy(all, (r) => String(r.taxonomy));
  const fields = node.cms.formFields(node);
  const dialogs: Promise<HtmlString>[] = [];
  const rows = visible.map(({ term, depth }) => {
    const tid = Number(term.id);
    const pid = Number(term.parent_id) || 0;
    const isFlatTag = term.taxonomy === "tag" && !pid;
    const sameTaxParents = isFlatTag ? [] : (byTax.get(String(term.taxonomy)) ?? []).filter((other) => Number(other.id) !== tid);
    const dlgId = `wp-term-${tid}`;
    const countNum = Number(term.count || 0);
    const filterParam = term.taxonomy === "tag" ? "wp_tag" : "wp_cat";
    const countCell = blogUrl && countNum > 0 && (term.taxonomy === "category" || term.taxonomy === "tag")
      ? html`<a href="${backend.toUrl(blogUrl, { [filterParam]: term.slug })}" target=_blank>${countNum}</a>`
      : html`${countNum}`;

    dialogs.push(renderDialog(dlgId, html.async`${t`Edit`} · ${term.name}`, html.async`<form id="${dlgId}-f" method=post class=wp-form>${fields}
        <div class=u2-grid style="--u2-Gap:.75rem">
          <label>${t`Name`} <input name=edit_name value="${term.name}" required autofocus></label>
          <label>${t`Slug`} <input name=edit_slug value="${term.slug}" required></label>
        </div>
        ${isFlatTag ? html`<input type=hidden name=edit_parent_id value=0>` : html.async`<label>${t`Parent`}
          <select name=edit_parent_id>
            <option value=0>— ${t`None`} —</option>
            ${sameTaxParents.map((p) => html`<option value="${p.id}"${Number(p.id) === pid ? " selected" : ""}>${p.name}</option>`)}
          </select>
        </label>`}
        <label>${t`Description`} <textarea name=edit_description rows=3>${term.description}</textarea></label>
      </form>`, html.async`<button form="${dlgId}-f" name=update_term value="${tid}">${t`Update`}</button>`, t));

    return html.async`<tr>
      <td>
        <b>${"— ".repeat(depth)}${term.name}</b>
        <form method=post class=wp-row-actions>${fields}
          <button type=button class=u2-unstyle command=show-modal commandfor="${dlgId}">${t`Edit`}</button>
          <button name=delete_term value="${tid}" class="u2-unstyle -danger">Delete</button>
        </form>
      <td><small class=u2-badge style="--color:var(--gray)">${term.taxonomy}</small>
      <td><small>${term.description || "—"}</small>
      <td><code>${term.slug}</code>
      <td>${countCell}
    </tr>`;
  });

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -side">
      <div class=-head>${t`Add New Term`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <form method=post class=wp-form>${fields}
        <label>${t`Taxonomy`} <input name=taxonomy value="${taxFilter === "tag" ? "tag" : "category"}" list=wp-tax-list required></label>
        <datalist id=wp-tax-list><option value=category><option value=tag></datalist>
        <label>${t`Name`} <input name=name required placeholder="e.g. Tutorials"></label>
        <label>${t`Slug`} <input name=slug placeholder="auto-generated"></label>
        <label>${t`Parent Category`}
          <select name=parent_id>
            <option value=0>— ${t`None`} —</option>
            ${categories.map((c) => html`<option value="${c.id}">${c.name}</option>`)}
          </select>
        </label>
        <label>${t`Description`} <textarea name=description rows=3 placeholder="Optional description"></textarea></label>
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=create_term value=1>${t`Add New Term`}</button></div>
      </form>
    </div>

    <div class="u2-card -main">
      <div class=-head>${t`Categories & Tags`}</div>
      <div class=wp-toolbar>
        ${tabs}
        <form method=get>${backend.toFields(url)}
          <input type=hidden name=tax value="${taxFilter}">
          <input type=search name=q value="${query.q}" placeholder="${t`Search terms`}…">
          <button>${t`Search`}</button>
        </form>
      </div>
      <table class=u2-table>
        <thead><tr><th>${t`Name`}<th>${t`Taxonomy`}<th>${t`Description`}<th>${t`Slug`}<th>${t`Count`}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${pager((p) => link(taxFilter, p), t)}
      ${dialogs}
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const total = await app.db.one`SELECT count(*) FROM wp_term`;
  return html.async`<div class=-body><b>${Number(total)}</b> ${app.t`terms`}</div>`;
}

export const cms = { node: { access: 1, render } };

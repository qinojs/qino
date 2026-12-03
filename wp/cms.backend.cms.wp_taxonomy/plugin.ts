import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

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
  const { db, t } = node.app;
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
  const filtered = taxFilter === "all" ? all : all.filter((r) => String(r.taxonomy) === taxFilter);
  const ordered = orderHierarchical(filtered);

  const catCount = all.filter((r) => r.taxonomy === "category").length;
  const tagCount = all.filter((r) => r.taxonomy === "tag").length;
  const categories = all.filter((r) => r.taxonomy === "category");

  const tabs = ([
    ["all", "All", all.length],
    ["category", "Categories", catCount],
    ["tag", "Tags", tagCount],
  ] as const).map(([key, label, n]) =>
    html`<a href="?tax=${key}" class="${taxFilter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const rows = ordered.map(({ term, depth }) => {
    const tid = Number(term.id);
    const pid = Number(term.parent_id) || 0;
    const sameTaxParents = all.filter((other) => String(other.taxonomy) === String(term.taxonomy) && Number(other.id) !== tid);
    return html.async`<tr>
      <td>
        <b>${"— ".repeat(depth)}${term.name}</b>
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
          <button name=delete_term value="${tid}" class="u2-unstyle -danger">Delete</button>
        </form>
        <details style="margin-top:.3rem;font-size:.825rem">
          <summary style="cursor:pointer;opacity:.75">${t`Edit`}</summary>
          <form method=post class=wp-form style="padding:.4rem 0 .2rem">${node.cms.formFields(node)}
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(9rem,1fr));gap:.45rem">
              <label>${t`Name`} <input name=edit_name value="${term.name}" required></label>
              <label>${t`Slug`} <input name=edit_slug value="${term.slug}" required></label>
              <label>${t`Parent`}
                <select name=edit_parent_id>
                  <option value="0">— ${t`None`} —</option>
                  ${sameTaxParents.map((p) => html`<option value="${p.id}"${Number(p.id) === pid ? " selected" : ""}>${p.name}</option>`)}
                </select>
              </label>
            </div>
            <label>${t`Description`} <input name=edit_description value="${term.description ?? ""}"></label>
            <div class=wp-form-actions><button name=update_term value="${tid}">${t`Update`}</button></div>
          </form>
        </details>
      <td><span class=wp-pill>${term.taxonomy}</span>
      <td><small>${term.description || "—"}</small>
      <td><code>${term.slug}</code>
      <td>${term.count}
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
      <div class=wp-toolbar><nav class=wp-tabs>${tabs}</nav></div>
      <table class=u2-table>
        <thead><tr><th>${t`Name`}<th>${t`Taxonomy`}<th>${t`Description`}<th>${t`Slug`}<th>${t`Count`}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const total = await app.db.one`SELECT count(*) FROM wp_term`;
  return html.async`<div class=-body><b>${Number(total)}</b> ${app.t`terms`}</div>`;
}

export const cms = { node: { render } };

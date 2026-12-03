import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { ensureTerm } from "../wp.taxonomy/mod.ts";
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

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;

  if (vars.create_term && typeof vars.name === "string" && vars.name.trim()) {
    await ensureTerm(node.app, String(vars.taxonomy || "category"), vars.name.trim(), {
      slug: String(vars.slug || "").trim() || undefined,
      description: String(vars.description || "").trim(),
    });
  }
  if (vars.delete_term) {
    const id = Number(vars.delete_term);
    await db.exec`DELETE FROM wp_term_node WHERE term_id = ${id}`;
    await db.exec`DELETE FROM wp_term WHERE id = ${id}`;
  }

  const all = await db.query<Row>`SELECT t.*, (SELECT COUNT(*) FROM wp_term_node tn WHERE tn.term_id = t.id) AS count
    FROM wp_term t ORDER BY t.taxonomy, t.sort, t.name`;

  const taxFilter = String(ctx.req.query.tax ?? "all");
  const terms = taxFilter === "all" ? all : all.filter((r) => String(r.taxonomy) === taxFilter);

  const catCount = all.filter((r) => r.taxonomy === "category").length;
  const tagCount = all.filter((r) => r.taxonomy === "tag").length;

  const tabs = ([
    ["all", "All", all.length],
    ["category", "Categories", catCount],
    ["tag", "Tags", tagCount],
  ] as const).map(([key, label, n]) =>
    html`<a href="?tax=${key}" class="${taxFilter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const rows = terms.map((term) => html`<tr>
    <td>
      <b>${term.name}</b>
      <form method=post class=wp-row-actions>${node.cms.formFields(node)}
        <button name=delete_term value="${term.id}" class="u2-unstyle -danger">Delete</button>
      </form>
    <td><span class=wp-pill>${term.taxonomy}</span>
    <td><small>${term.description || "—"}</small>
    <td><code>${term.slug}</code>
    <td>${term.count}
  </tr>`);

  return html.async`<div class=wp-split>
    <div class="u2-card -side">
      <div class=-head>${t`Add New Term`}</div>
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Taxonomy`} <input name=taxonomy value="${taxFilter === "tag" ? "tag" : "category"}" list=wp-tax-list required></label>
        <datalist id=wp-tax-list><option value=category><option value=tag></datalist>
        <label>${t`Name`} <input name=name required placeholder="e.g. Tutorials"></label>
        <label>${t`Slug`} <input name=slug placeholder="auto-generated"></label>
        <label>${t`Description`} <textarea name=description rows=3 placeholder="Optional description"></textarea></label>
        <div class=wp-form-actions><button name=create_term value=1>${t`Add New Term`}</button></div>
      </form>
    </div>

    <div class="u2-card -main">
      <div class=-head>${t`Categories & Tags`}</div>
      <nav class=wp-tabs>${tabs}</nav>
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

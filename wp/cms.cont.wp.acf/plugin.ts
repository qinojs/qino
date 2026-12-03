import { html } from "@qino/qino";

import { getPageFields, parseFields, setPageFields } from "../wp.acf/mod.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    group: { type: "string", default: "", description: "Slug of the ACF field group to display/edit." },
  },
};

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  const page = await node.page();
  const edit = await node.edit();
  const slug = String(node.settings.group() || "").trim();

  if (!slug) {
    return edit ? html.async`<div class=wp-acf><p><small>${t`Set a Custom Field group slug in block settings.`}</small></p></div>` : html``;
  }

  const group = await db.row`SELECT title, fields_json FROM wp_field_group WHERE slug = ${slug}`;
  if (!group) {
    return edit ? html.async`<div class=wp-acf><p><small>Unknown field group "${slug}".</small></p></div>` : html``;
  }

  const defs = parseFields(group.fields_json);

  if (edit && vars.wp_acf_save) {
    const next: Record<string, string> = {};
    for (const f of defs) {
      next[f.key] = f.type === "boolean"
        ? (vars[`f_${f.key}`] ? "1" : "0")
        : String(vars[`f_${f.key}`] ?? "").trim();
    }
    await setPageFields(node.app, page.id, slug, next);
  }

  const values = await getPageFields(node.app, page.id, slug);

  const list = defs
    .filter((f) => values[f.key])
    .map((f) => {
      const val = values[f.key];
      const rendered = f.type === "url"
        ? html`<a href="${val}" target=_blank rel="noopener noreferrer">${val}</a>`
        : f.type === "boolean"
        ? html`${val === "1" ? "✓" : "—"}`
        : html`${val}`;
      return html`<dt>${f.label}</dt><dd>${rendered}</dd>`;
    });

  const editor = edit ? html.async`<details open><summary>${t`Edit`} ${group.title}</summary>
    <form method=post class=u2-grid style="gap:.4rem">${node.cms.formFields(node)}
      ${defs.map((f) => {
        const val = values[f.key] ?? "";
        if (f.type === "textarea") return html`<label>${f.label} <textarea name="f_${f.key}" rows=3>${val}</textarea></label>`;
        if (f.type === "boolean") return html`<label><input type=checkbox name="f_${f.key}" value=1${val === "1" ? " checked" : ""}> ${f.label}</label>`;
        if (f.type === "select" && f.options?.length) {
          return html`<label>${f.label} <select name="f_${f.key}">${f.options.map((o) => html`<option value="${o}"${val === o ? " selected" : ""}>${o}</option>`)}</select></label>`;
        }
        return html`<label>${f.label} <input type="${f.type === "number" || f.type === "url" || f.type === "date" ? f.type : "text"}" name="f_${f.key}" value="${val}"></label>`;
      })}
      <button name=wp_acf_save value=1>${t`Save fields`}</button>
    </form>
  </details>` : "";

  return html.async`<section class="wp-acf u2-width">
    ${list.length ? html`<dl class=-list>${list}</dl>` : ""}
    ${editor}
  </section>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};

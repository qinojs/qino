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
      const rendered = f.type === "url" && /^(https?:\/\/|\/)/i.test(val)
        ? html`<a href="${val}" target=_blank rel="noopener noreferrer">${val}</a>`
        : f.type === "boolean"
        ? html`${val === "1" ? "✓" : "—"}`
        : html`${val}`;
      return html`<dt>${f.label}</dt><dd>${rendered}</dd>`;
    });

  const dlgId = `wp-acf-${node.id}`;
  const editor = edit ? html.async`<div style="margin-top:.5rem">
    <button type=button command=show-modal commandfor="${dlgId}" onclick="if(!('commandForElement' in this))document.getElementById('${dlgId}')?.showModal()">${t`Edit`} ${group.title}</button>
  </div>
  <dialog id="${dlgId}" closedby=any aria-labelledby="${dlgId}-t" style="width:min(34rem,92vw);padding:1.1rem;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:var(--radius,.5rem)">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">
      <h1 id="${dlgId}-t" style="margin:0;font-size:1.05rem">${t`Edit`} · ${group.title}</h1>
      <button type=button class=u2-unstyle command=close commandfor="${dlgId}" onclick="if(!('commandForElement' in this))this.closest('dialog')?.close()" aria-label="${t`Close`}">×</button>
    </div>
    <form method=post style="display:grid;gap:.65rem">${node.cms.formFields(node)}
      ${defs.map((f) => {
        const val = values[f.key] ?? "";
        if (f.type === "textarea") return html`<label style="display:grid;gap:.2rem">${f.label} <textarea name="f_${f.key}" rows=3>${val}</textarea></label>`;
        if (f.type === "boolean") return html`<label style="display:inline-flex;align-items:center;gap:.4rem"><input type=checkbox name="f_${f.key}" value=1${val === "1" ? " checked" : ""}> ${f.label}</label>`;
        if (f.type === "select" && f.options?.length) {
          return html`<label style="display:grid;gap:.2rem">${f.label} <select name="f_${f.key}">${f.options.map((o) => html`<option value="${o}"${val === o ? " selected" : ""}>${o}</option>`)}</select></label>`;
        }
        return html`<label style="display:grid;gap:.2rem">${f.label} <input type="${f.type === "number" || f.type === "url" || f.type === "date" ? f.type : "text"}" name="f_${f.key}" value="${val}"></label>`;
      })}
      <div style="display:flex;justify-content:flex-end;gap:.5rem;margin-top:.25rem">
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" onclick="if(!('commandForElement' in this))this.closest('dialog')?.close()">${t`Cancel`}</button>
        <button name=wp_acf_save value=1>${t`Save fields`}</button>
      </div>
    </form>
  </dialog>` : "";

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

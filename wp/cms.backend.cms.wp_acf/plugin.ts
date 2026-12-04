import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { parseFields, saveFieldGroup } from "../wp.acf/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { FieldDef } from "../wp.acf/mod.ts";

const { name } = manifest;

const FIELD_TYPES: { value: FieldDef["type"]; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "textarea", label: "Textarea" },
  { value: "number", label: "Number" },
  { value: "url", label: "URL" },
  { value: "date", label: "Date" },
  { value: "boolean", label: "Checkbox (Boolean)" },
  { value: "select", label: "Select Dropdown" },
];

function toKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function toSlug(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Custom Fields (ACF)", de: "Custom Fields (ACF)" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in(name);
  let activeSlug = String(vars.group ?? ctx.req.query.group ?? "").trim();

  if (vars.create_group && typeof vars.title === "string" && vars.title.trim()) {
    const title = vars.title.trim();
    const slug = toSlug(String(vars.slug || title)) || `group-${Date.now()}`;
    const existing = await db.row`SELECT fields_json FROM wp_field_group WHERE slug = ${slug}`;
    await saveFieldGroup(node.app, slug, title, existing ? parseFields(existing.fields_json) : []);
    activeSlug = slug;
  }

  if (vars.delete_group) {
    const slug = String(vars.delete_group);
    await db.table("wp_field_value").deleteWhere({ group_slug: slug });
    await db.table("wp_field_group").deleteWhere({ slug });
    if (activeSlug === slug) activeSlug = "";
  }

  if (activeSlug && (vars.add_field || vars.del_field !== undefined || vars.move_field)) {
    const row = await db.row`SELECT title, fields_json FROM wp_field_group WHERE slug = ${activeSlug}`;
    if (row) {
      const fields = parseFields(row.fields_json);
      let changed = false;

      if (vars.add_field && typeof vars.field_label === "string" && vars.field_label.trim()) {
        const label = vars.field_label.trim();
        const key = toKey(String(vars.field_key || label)) || `field_${fields.length + 1}`;
        const rawType = String(vars.field_type || "text");
        const type = (FIELD_TYPES.some((ft) => ft.value === rawType) ? rawType : "text") as FieldDef["type"];
        const options = type === "select"
          ? String(vars.field_options ?? "").split(",").map((s) => s.trim()).filter(Boolean)
          : undefined;
        const idx = fields.findIndex((f) => f.key === key);
        const def: FieldDef = options?.length ? { key, label, type, options } : { key, label, type };
        if (idx >= 0) fields[idx] = def;
        else fields.push(def);
        changed = true;
      }

      if (vars.del_field !== undefined && vars.del_field !== "") {
        const idx = Number(vars.del_field);
        if (idx >= 0 && idx < fields.length) {
          fields.splice(idx, 1);
          changed = true;
        }
      }

      if (typeof vars.move_field === "string") {
        const [dir, rawIdx] = vars.move_field.split("|");
        const idx = Number(rawIdx);
        const delta = dir === "up" ? -1 : 1;
        if (idx >= 0 && idx + delta >= 0 && idx + delta < fields.length) {
          [fields[idx], fields[idx + delta]] = [fields[idx + delta], fields[idx]];
          changed = true;
        }
      }

      if (changed) await saveFieldGroup(node.app, activeSlug, String(row.title), fields);
    }
  }

  const groups = await db.query<Row>`SELECT * FROM wp_field_group ORDER BY title`;
  if (!activeSlug && groups.length) activeSlug = String(groups[0].slug);
  const active = groups.find((g) => String(g.slug) === activeSlug);
  const activeFields = active ? parseFields(active.fields_json) : [];
  const baseUrl = await node.url();

  const groupRows = groups.map((g) => {
    const slug = String(g.slug);
    const count = parseFields(g.fields_json).length;
    const isCurrent = slug === activeSlug;
    return html.async`<tr${isCurrent ? html` style="background:color-mix(in srgb,var(--wp-accent,#2271b1) 8%,transparent)"` : ""}>
      <td><a href="${baseUrl}?group=${encodeURIComponent(slug)}"><b>${g.title}</b></a><br><small><code>${slug}</code> · ${count} ${t`fields`}</small>
      <td style="text-align:right"><form method=post>${node.cms.formFields(node)}<button name=delete_group value="${slug}" class=u2-unstyle title="${t`Delete group`}">×</button></form>
    </tr>`;
  });

  const fieldRows = activeFields.map((f, i) => html.async`<tr>
    <td><b>${f.label}</b>
    <td><code>${f.key}</code>
    <td><small class=u2-badge style="--color:var(--gray)">${f.type}</small>
    <td><small>${f.options?.join(", ") || "—"}</small>
    <td style="text-align:right;white-space:nowrap">
      <form method=post style="display:inline-flex;gap:.35rem">${node.cms.formFields(node)}
        <input type=hidden name=group value="${activeSlug}">
        <button name=move_field value="up|${i}" class=u2-unstyle title="${t`Move up`}">↑</button>
        <button name=move_field value="down|${i}" class=u2-unstyle title="${t`Move down`}">↓</button>
        <button name=del_field value="${i}" class=u2-unstyle title="${t`Remove field`}">×</button>
      </form>
    </tr>`);

  const typeOptions = FIELD_TYPES.map((ft) => html`<option value="${ft.value}">${ft.label}</option>`);

  return html.async`<div class="u2-flex wp-split">
    <div class="-side" style="display:grid;gap:1rem;align-content:start">
      <div class=u2-card>
        <div class=-head>${t`Field Groups`} (${groups.length})</div>
        ${groups.length
          ? html.async`<table class=u2-table><tbody>${groupRows}</tbody></table>`
          : html.async`<div class=-body><small>${t`No field groups yet.`}</small></div>`}
      </div>

      <div class=u2-card>
        <div class=-head>${t`New Field Group`}</div>
        <form method=post class=wp-form>${node.cms.formFields(node)}
          <label>${t`Title`} <input name=title required placeholder="Team Member"></label>
          <label>${t`Slug (optional)`} <input name=slug placeholder="team-member"></label>
          <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=create_group value=1>${t`Create Group`}</button></div>
        </form>
      </div>
    </div>

    <div class="u2-card -main">
      ${active
        ? html.async`
          <div class=-head>${active.title} · <code>${active.slug}</code> (${activeFields.length})</div>
          ${fieldRows.length
            ? html.async`<table class=u2-table>
              <thead><tr><th>${t`Label`}<th>${t`Key`}<th>${t`Type`}<th>${t`Options`}<th></tr></thead>
              <tbody>${fieldRows}</tbody>
            </table>`
            : html.async`<div class=-body><p><small>${t`No fields in this group yet. Add your first field below.`}</small></p></div>`}
          <div class=-body style="border-top:1px solid var(--wp-border,color-mix(in srgb,currentColor 14%,transparent))">
            <h4 style="margin:0 0 .65rem">${t`Add Field`}</h4>
            <form method=post class=wp-form style="padding:0">${node.cms.formFields(node)}
              <input type=hidden name=group value="${activeSlug}">
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(11rem,1fr));gap:.65rem">
                <label>${t`Label`} <input name=field_label required placeholder="Role"></label>
                <label>${t`Key (auto)`} <input name=field_key placeholder="role"></label>
                <label>${t`Type`} <select name=field_type>${typeOptions}</select></label>
                <label>${t`Select Options`} <input name=field_options placeholder="Draft, Active, Archived"></label>
              </div>
              <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=add_field value=1>${t`Add Field`}</button></div>
            </form>
          </div>`
        : html.async`<div class=-body><p>${t`Create a field group on the left to start adding custom fields.`}</p></div>`}
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM wp_field_group`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`field groups`}</div>`;
}

export const cms = { node: { render } };

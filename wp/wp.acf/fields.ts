import { ApiError, sql } from "@qino/qino";

import { contextFor, expand, matches, taxonomySlug } from "./pub/rules.mjs";

import type { Ctx } from "@qino/qino";
import type { Definition, FieldDef, Values } from "./mod.ts";

export { contextFor, expand, matches };

// A grouped clone changes presentation only. Its children still use the surrounding storage.
export function valueFields(fields: FieldDef[]): FieldDef[] {
  if (!fields.some(f => f.type === "clone")) return fields;
  return fields.flatMap(f => f.type === "clone" ? valueFields(f.sub_fields ?? []) : [f]);
}

export function fieldTaxonomies(fields: FieldDef[]) {
  const names = new Map<string, string>();
  function collect(fields: FieldDef[]) {
    for (const field of fields) {
      if (field.type === "taxonomy") {
        const name = String(field.taxonomy || "category");
        names.set(taxonomySlug(name), name);
      }
      if (field.sub_fields) collect(field.sub_fields);
      for (const layout of Object.values(field.layouts ?? {})) collect(layout.sub_fields);
    }
  }
  collect(fields);
  return names;
}

export function loadTerms(fields: FieldDef[], values: Values, terms: Values[]) {
  for (const field of valueFields(fields)) {
    if (field.type !== "taxonomy" || !Number(field.load_terms)) continue;
    const tax = taxonomySlug(String(field.taxonomy || "category"));
    const ids = terms.filter(t => t.taxonomy === tax).map(t => String(t.id));
    values[field.name] = ["radio", "select"].includes(String(field.field_type)) ? ids[0] ?? "" : ids;
  }
}

export function fieldChanges(ctx: Ctx, fields: FieldDef[], current: Values, submitted: Values) {
  const context = contextFor(fields, { ...current, ...submitted });
  const next = Object.fromEntries(valueFields(fields).filter(field => {
    if (!field.name || !Object.hasOwn(submitted, field.name)) return false;
    if (field.type !== "taxonomy" || !Number(field.save_terms)) return true;
    return ctx.user?.superuser && matches(field.conditional_logic, context);
  }).map(field => [field.name, submitted[field.name]]));
  validate(fields, { ...current, ...next });
  return next;
}

// Called inside the field update transaction. A taxonomy shared by several fields is replaced once.
export async function saveTerms(ctx: Ctx, pageId: number, updates: { fields: FieldDef[]; next: Values }[]) {
  const assignments = new Map<string, Set<number>>();
  for (const { fields, next } of updates) {
    for (const field of valueFields(fields)) {
      if (field.type !== "taxonomy" || !Number(field.save_terms) || !Object.hasOwn(next, field.name)) continue;
      if (!ctx.user?.superuser) throw new ApiError(403, "Assigning taxonomy terms requires administrator access");
      if (!ctx.app.modules.get("wp.taxonomy")) throw new ApiError(422, "Taxonomy module unavailable");
      const tax = taxonomySlug(String(field.taxonomy || "category"));
      const ids = assignments.get(tax) ?? new Set<number>();
      for (const id of [next[field.name]].flat()) {
        if (id === "" || id == null) continue;
        if (!["number", "string"].includes(typeof id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1) throw new ApiError(422, "Invalid term ID");
        ids.add(Number(id));
      }
      assignments.set(tax, ids);
    }
  }
  const { db } = ctx.app;
  for (const [tax, ids] of assignments) {
    await db.exec`DELETE FROM wp_term_node WHERE page_id = ${pageId} AND term_id IN (SELECT id FROM wp_term WHERE taxonomy = ${tax})`;
    if (!ids.size) continue;
    const result = await db.exec`INSERT INTO wp_term_node (page_id, term_id)
      SELECT ${pageId}, id FROM wp_term WHERE taxonomy = ${tax} AND id IN (${sql.join([...ids].map(id => sql`${id}`), ", ")})`;
    if (result.affectedRows !== ids.size) throw new ApiError(422, "Term does not belong to the selected taxonomy");
  }
}

export function matchesBlock(group: Definition, block: string, postType: string) {
  return group.location?.some(rules => rules.some(rule => rule.param === "block") &&
    matches([rules], { block, post_type: postType }));
}

export function validate(fields: FieldDef[], values: Values, parent: Values = {}) {
  if (!values || Array.isArray(values) || typeof values !== "object") throw new ApiError(422, "Invalid ACF values");
  const context = contextFor(fields, values, parent);
  for (const f of fields) {
    if (!matches(f.conditional_logic, context)) continue;
    if (f.type === "clone") {
      validate(f.sub_fields ?? [], values, context);
      continue;
    }
    if (!f.name) continue;
    const value = values[f.name] ?? f.default_value;
    const invalid = () => new ApiError(422, `Invalid value for ${f.label || f.name}`);
    if (value == null || value === "" || (Array.isArray(value) && !value.length)) {
      if (Number(f.required) || ["gallery", "repeater", "flexible_content", "relationship"].includes(f.type) && Number(f.min) > 0) throw invalid();
      continue;
    }
    if (f.type === "group") validate(f.sub_fields ?? [], value as Values, context);
    if (["repeater", "flexible_content", "gallery", "relationship"].includes(f.type)) {
      if (!Array.isArray(value) || value.length < Number(f.min) || Number(f.max) > 0 && value.length > Number(f.max)) throw invalid();
      if (f.type === "gallery" || f.type === "relationship") continue;
      const layouts = Object.values(f.layouts ?? {});
      for (const row of value) {
        const children = f.type === "repeater" ? f.sub_fields : layouts.find(l => l.name === row?.acf_fc_layout)?.sub_fields;
        if (!children) throw invalid();
        validate(children, row, context);
      }
      for (const layout of layouts) {
        const count = value.filter(row => row.acf_fc_layout === layout.name).length;
        if (count < Number(layout.min) || Number(layout.max) > 0 && count > Number(layout.max)) throw invalid();
      }
    }
    if (f.type === "number" || f.type === "range") {
      if (!Number.isFinite(Number(value)) || String(f.min ?? "") && Number(value) < Number(f.min) ||
        String(f.max ?? "") && Number(value) > Number(f.max)) throw invalid();
    }
    if (Number(f.maxlength) > 0 && String(value).length > Number(f.maxlength)) throw invalid();
    if (f.choices && !Number(f.allow_custom) && !Number(f.other_choice) && !Number(f.create_options)) {
      for (const choice of [value].flat()) if (!Object.hasOwn(f.choices, String(choice))) throw invalid();
    }
  }
}

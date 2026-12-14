import { ApiError } from "@qino/qino";

import { contextFor, expand, matches } from "./pub/rules.mjs";

import type { Definition, FieldDef, Values } from "./mod.ts";

export { contextFor, expand, matches };

// A grouped clone changes presentation only. Its children still use the surrounding storage.
export function valueFields(fields: FieldDef[]): FieldDef[] {
  if (!fields.some(f => f.type === "clone")) return fields;
  return fields.flatMap(f => f.type === "clone" ? valueFields(f.sub_fields ?? []) : [f]);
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
    if (f.choices && !f.allow_custom && !f.other_choice && !f.create_options) {
      for (const choice of [value].flat()) if (!Object.hasOwn(f.choices, String(choice))) throw invalid();
    }
  }
}

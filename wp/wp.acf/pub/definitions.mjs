function checkRules(rules, key) {
  if (!rules) return;
  if (!Array.isArray(rules) || rules.some(group => !Array.isArray(group) ||
    group.some(rule => !rule || typeof rule[key] !== "string" || typeof rule.operator !== "string"))) {
    throw new Error("Invalid ACF rules");
  }
}

function checkFields(fields, keys, depth = 0) {
  if (!Array.isArray(fields) || depth > 40) throw new Error("Invalid ACF field list");
  for (const field of fields) {
    if (!/^field_[\w-]+$/.test(field.key) || keys.has(field.key) || typeof field.type !== "string" || !field.type ||
      typeof field.name !== "string" || ["__proto__", "constructor", "prototype"].includes(field.name)) {
      throw new Error(`Invalid or duplicate ACF field: ${field.key}`);
    }
    keys.add(field.key);
    checkRules(field.conditional_logic, "field");
    if (field.clone && !Array.isArray(field.clone)) throw new Error("Invalid ACF clone selection");
    if (field.sub_fields) checkFields(field.sub_fields, keys, depth + 1);
    for (const layout of Object.values(field.layouts ?? {})) checkFields(layout.sub_fields ?? [], keys, depth + 1);
  }
}

/** @returns {import("../mod.ts").Definition[]} */
export function parseDefinitions(input) {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  const items = Array.isArray(data) ? data : [data];
  const keys = new Set();
  for (const item of items) {
    if (!item || !/^(group|post_type|taxonomy|ui_options_page)_[\w-]+$/.test(item.key) ||
      item.key.length > 80 || !item.title?.trim() || keys.has(item.key)) throw new Error("Invalid or duplicate ACF definition");
    keys.add(item.key);
    checkRules(item.location, "param");
    if (item.key.startsWith("group_")) checkFields(item.fields, keys);
  }
  return items;
}

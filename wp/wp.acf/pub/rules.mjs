// WordPress calls its built-in tag taxonomy post_tag. Qino stores taxonomy slugs, as slugify() of wp.taxonomy forms them.
export function taxonomySlug(name = "category") {
  return name === "post_tag" ? "tag" : String(name || "category").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
}

export function matches(rules, context) {
  return !rules || !rules.length || rules.some(and => and.every(rule => {
    const key = rule.field ?? rule.param ?? "";
    if (!Object.hasOwn(context, key)) return false;
    const value = context[key];
    const list = (Array.isArray(value) ? value : [value ?? ""]).map(String);
    const target = String(rule.value);
    const number = Array.isArray(value) ? value.length : Number.parseFloat(value);
    switch (rule.operator) {
      case "==": return list.includes(target);
      case "!==":
      case "!=": return !list.includes(target);
      case "==empty": return !list.some(Boolean);
      case "!=empty": return list.some(Boolean);
      case "==contains": return Array.isArray(value) ? list.includes(target) : list[0].includes(target);
      case "!=contains": return Array.isArray(value) ? !list.includes(target) : !list[0].includes(target);
      case "==pattern":
        try { return new RegExp(target, "i").test(list[0]); }
        catch { return false; }
      case ">": return number > Number(target);
      case "<": return number < Number(target);
      default: return false;
    }
  }));
}

export function contextFor(fields, values, parent = {}) {
  return { ...parent, ...Object.fromEntries(fields.map(f => [f.key, values[f.name] ?? f.default_value ?? ""])) };
}

/** @param {import("../mod.ts").Definition[]} groups
 * @param {string} [key] */
export function expand(groups, key) {
  const sources = new Map();
  function index(fields) {
    for (const f of fields) {
      sources.set(f.key, [f]);
      index(f.sub_fields ?? []);
      for (const layout of Object.values(f.layouts ?? {})) index(layout.sub_fields ?? []);
    }
  }
  for (const group of groups) {
    sources.set(group.key, group.fields ?? []);
    index(group.fields ?? []);
  }
  let remaining = 25000;
  /** @returns {import("../mod.ts").FieldDef[]} */
  function resolve(fields, path) {
    return fields.flatMap(f => {
      if (--remaining < 0 || path.length > 60) throw new Error("ACF clone expansion too large");
      if (path.includes(f.key)) return [];
      const next = [...path, f.key];
      if (f.type === "clone") {
        const children = resolve((f.clone ?? []).flatMap(key => sources.get(key) ?? []), next);
        // Repeated sources share field keys. Keep conditions local to each instance.
        const grouped = f.display === "group" || f.conditional_logic?.length || children.some(child => child.conditional_logic?.length);
        const prefix = child => {
          if (child.type === "clone") return { ...child, sub_fields: child.sub_fields.map(prefix) };
          return {
            ...child,
            name: +f.prefix_name && child.name ? f.name + "_" + child.name : child.name,
            label: +f.prefix_label ? f.label + " " + child.label : child.label,
          };
        }
        const sub_fields = children.map(prefix);
        return grouped ? [{ ...f, sub_fields }] : sub_fields;
      }
      if (f.sub_fields) return [{ ...f, sub_fields: resolve(f.sub_fields, next) }];
      if (f.layouts) return [{ ...f, layouts: Object.values(f.layouts).map(l => ({ ...l, sub_fields: resolve(l.sub_fields ?? [], next) })) }];
      return [f];
    });
  }
  return groups.filter(g => g.fields && g.active !== false && (!key || g.key === key)).map(g => ({ ...g, fields: resolve(g.fields, []) }))
    .sort((a, b) => Number(a.menu_order ?? 0) - Number(b.menu_order ?? 0));
}

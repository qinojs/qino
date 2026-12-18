import { valueFields } from "./fields.ts";
import { taxonomySlug } from "./pub/rules.mjs";

import type { FieldDef, Values } from "./mod.ts";

const UTF8 = new TextEncoder(), DECODER = new TextDecoder("utf-8", { fatal: true });

// WordPress serializes array-valued metadata with byte lengths, including nested arrays.
export function serialize(value: unknown): string {
  if (value == null) return "N;";
  if (typeof value === "boolean") return `b:${Number(value)};`;
  if (typeof value === "number") return `${Number.isInteger(value) ? "i" : "d"}:${value};`;
  if (typeof value === "string") return `s:${UTF8.encode(value).length}:"${value}";`;
  const pairs = Object.entries(value).map(([k, v]) => serialize(Array.isArray(value) ? Number(k) : k) + serialize(v));
  return `a:${pairs.length}:{${pairs.join("")}}`;
}

// Decode data only. PHP objects and references are deliberately unsupported.
export function unserialize(raw: string): unknown {
  if (!/^a:\d+:{/.test(raw)) return raw;
  const data = UTF8.encode(raw);
  let pos = 0;
  const invalid = () => new Error("Invalid serialized WordPress metadata");
  function take(token: string) {
    for (const char of token) if (data[pos++] !== char.charCodeAt(0)) throw invalid();
  }
  function number(end: string) {
    const stop = data.indexOf(end.charCodeAt(0), pos);
    if (stop <= pos || stop - pos > 32) throw invalid();
    const value = Number(DECODER.decode(data.subarray(pos, stop)));
    if (!Number.isFinite(value)) throw invalid();
    pos = stop + 1;
    return value;
  }
  function read(depth: number): unknown {
    if (depth > 64) throw invalid();
    const type = String.fromCharCode(data[pos++]);
    if (type === "N") { take(";"); return null; }
    take(":");
    if (type === "i" || type === "d") return number(";");
    if (type === "b") return !!number(";");
    if (type !== "a" && type !== "s") throw invalid();
    const size = number(":");
    if (!Number.isSafeInteger(size) || size < 0 || size > data.length) throw invalid();
    if (type === "s") {
      take('"');
      const text = DECODER.decode(data.subarray(pos, pos + size));
      pos += size;
      take('";');
      return text;
    }
    take("{");
    const pairs: [string | number, unknown][] = [];
    for (let i = 0; i < size; i++) {
      const key = read(depth + 1);
      if (typeof key !== "number" && typeof key !== "string") throw invalid();
      pairs.push([key, read(depth + 1)]);
    }
    take("}");
    return pairs.every(([key], i) => i === key) ? pairs.map(([, v]) => v) : Object.fromEntries(pairs);
  }
  const result = read(0);
  if (pos !== data.length) throw invalid();
  return result;
}

// Attachment IDs only have meaning in their source installation.
function mapMedia(field: FieldDef, value: unknown, media: Map<number, number>, missing?: Set<number>) {
  function remap(id: unknown) {
    const source = Number(id);
    if (!Number.isSafeInteger(source) || source < 1) return "";
    const target = media.get(source);
    if (!target) missing?.add(source);
    return target ? String(target) : "";
  }
  if (field.type === "gallery") return [value].flat().map(remap).filter(Boolean);
  if (field.type === "image" || field.type === "file") return remap(value);
  if (field.type === "icon_picker" && value && typeof value === "object" && "type" in value && value.type === "media_library" && "value" in value) {
    return { ...value, value: remap(value.value) };
  }
  return value;
}

export function fromMeta(fields: FieldDef[], meta: Values, prefix = "", ids?: { media: Map<number, number>; missingMedia?: Set<number>; pages: Map<number, number>; missingPages?: Set<number>; terms?: Map<string, number>; users?: Map<number, number>; missingUsers?: Set<number>; block?: boolean }): Values {
  const pairs = [];
  for (const f of valueFields(fields)) {
    if (!f.name) continue;
    const key = prefix + f.name;
    const ref = meta["_" + key];
    const keyed = ids?.block && !prefix && ref == null && Object.hasOwn(meta, f.key);
    if (!keyed && (ref != null ? ref !== f.key : !prefix)) continue;
    const raw = meta[keyed ? f.key : key];
    if (raw == null && f.type !== "group") continue;
    let value = typeof raw === "string" && !ids?.block ? unserialize(raw) : raw;
    // Block editor values can be nested by field key. Saved metadata uses flat, numbered names.
    const children = (fields: FieldDef[], nested: unknown, suffix: string) => {
      if (ids?.block && nested && typeof nested === "object") {
        const data = { ...nested } as Values;
        for (const child of valueFields(fields)) {
          if (child.name && Object.hasOwn(data, child.name) && !Object.hasOwn(data, child.key)) data["_" + child.name] ??= child.key;
        }
        return fromMeta(fields, data, "", ids);
      }
      return fromMeta(fields, meta, key + suffix, ids);
    }
    if (f.type === "group") value = children(f.sub_fields ?? [], value, "_");
    if (f.type === "repeater" || f.type === "flexible_content") {
      const rows = ids?.block && value && typeof value === "object" ? Object.values(value)
        : f.type === "flexible_content" && Array.isArray(value) ? value : null;
      if (f.type === "repeater") {
        const count = rows?.length ?? Number(value);
        if (!Number.isSafeInteger(count) || count < 0 || !rows && count > Object.keys(meta).length) throw new Error("Invalid ACF row count");
        value = Array.from({ length: count }, (_, i) => children(f.sub_fields ?? [], rows?.[i], "_" + i + "_"));
      } else if (rows) {
        const layouts = Object.values(f.layouts ?? {});
        value = rows.map((row, i) => {
          const name = row && typeof row === "object" && "acf_fc_layout" in row ? row.acf_fc_layout : row;
          const layout = layouts.find(l => l.name === name);
          if (!layout) throw new Error("Missing ACF layout " + name);
          return { acf_fc_layout: name, ...children(layout.sub_fields, row, "_" + i + "_") };
        });
      }
    }
    if (f.type === "taxonomy" && ids?.terms) {
      const taxonomy = taxonomySlug(String(f.taxonomy || "category"));
      const term = (id: unknown) => String(ids.terms?.get(taxonomy + ":" + id) ?? "");
      value = Array.isArray(value) ? value.map(term).filter(Boolean) : term(value);
    }
    if (ids && ["user", "post_object", "relationship", "page_link"].includes(f.type)) {
      const users = f.type === "user";
      const targets = users ? ids.users : ids.pages;
      const missing = users ? ids.missingUsers : ids.missingPages;
      const resolve = (id: unknown) => {
        if (!/^\d+$/.test(String(id))) return users ? "" : id;
        const target = targets?.get(Number(id));
        if (!target && Number(id)) missing?.add(Number(id));
        return target ? String(target) : "";
      };
      value = Array.isArray(value) ? value.map(resolve).filter(Boolean) : resolve(value);
    }
    pairs.push([f.name, ids ? mapMedia(f, value, ids.media, ids.missingMedia) : value]);
  }
  return Object.fromEntries(pairs);
}

export function toMeta(fields: FieldDef[], values: Values, prefix = "", meta: Values = Object.create(null), media?: Map<number, number>): Values {
  for (const f of valueFields(fields)) {
    if (!f.name || !Object.hasOwn(values, f.name)) continue;
    const key = prefix + f.name;
    const value = values[f.name];
    meta["_" + key] = f.key;
    if (f.type === "group") {
      meta[key] = "";
      toMeta(f.sub_fields ?? [], value as Values, key + "_", meta, media);
    } else if (Array.isArray(value) && ["repeater", "flexible_content"].includes(f.type)) {
      meta[key] = f.type === "repeater" ? String(value.length) : value.map(row => row.acf_fc_layout);
      value.forEach((row, i) => {
        const layout = Object.values(f.layouts ?? {}).find(l => l.name === row.acf_fc_layout);
        toMeta(layout?.sub_fields ?? f.sub_fields ?? [], row, key + "_" + i + "_", meta, media);
      });
    } else meta[key] = media ? mapMedia(f, value, media) : value;
  }
  return meta;
}

// WP-CLI option list JSON contains unrelated settings too. Accept only ACF pairs.
export function optionMeta(input: string, prefix: string): Values {
  const rows = JSON.parse(input);
  if (!Array.isArray(rows)) throw new Error("Expected WP-CLI option list JSON");
  const meta: Values = Object.create(null);
  for (const row of rows) {
    const key = row?.option_name;
    if (typeof key !== "string" || !Object.hasOwn(row, "option_value")) throw new Error("Invalid WordPress option");
    if (!key.startsWith(prefix) && !key.startsWith("_" + prefix)) continue;
    if (Object.hasOwn(meta, key)) throw new Error("Duplicate WordPress option");
    meta[key] = row.option_value;
  }
  return Object.fromEntries(Object.entries(meta).filter(([key]) => key.startsWith("_" + prefix)
    ? Object.hasOwn(meta, key.slice(1)) : Object.hasOwn(meta, "_" + key)));
}

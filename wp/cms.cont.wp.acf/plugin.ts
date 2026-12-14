import { html, sql } from "@qino/qino";
import { sanitizeHtml } from "@qino/qino/cms";

import { contextFor, expand, matches, matchesBlock, validate, valueFields } from "../wp.acf/fields.ts";
import { optionStorage, setPageFields } from "../wp.acf/mod.ts";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { FieldDef, Values } from "../wp.acf/mod.ts";

const settingsSchema = {
  properties: {
    options: { type: "boolean", default: false, description: "Display global values from an ACF Options Page" },
    post_id: { type: "string", default: "", description: "Custom storage prefix for global options" },
    usePostMeta: { type: "boolean", default: false, description: "Store WordPress block fields on the page" },
    block: { type: "string", default: "", description: "WordPress block attributes (JSON)" },
    group: { type: "string", default: "", description: "ACF field group key (group_…)" },
  },
};

// ACF dates are local calendar values. UTC keeps them independent of the server's time zone.
function dateLabel(f: FieldDef, value: string, lang: string) {
  const raw = f.type === "time_picker" ? "1970-01-01 " + value : value;
  const parts = raw.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!parts) return value;
  const [, year, month, day, hour = "00", minute = "00", second = "00"] = parts;
  const date = new Date(Date.UTC(+year, +month - 1, +day, +hour, +minute, +second));
  const time = String(+hour % 12 || 12);
  const format = f.display_format || (f.type === "time_picker" ? "H:i" : f.type === "date_picker" ? "d/m/Y" : "d/m/Y H:i");
  const tokens: Record<string, string> = {
    d: day, j: String(+day), m: month, n: String(+month), Y: year, y: year.slice(2),
    H: hour, G: String(+hour), h: time.padStart(2, "0"), g: time, i: minute, s: second,
    a: +hour < 12 ? "am" : "pm", A: +hour < 12 ? "AM" : "PM",
  };
  return String(format).replace(/\\.|[A-Za-z]/g, token => {
    if (token.startsWith("\\")) return token.slice(1);
    if ("FMlD".includes(token)) {
      const part = "FM".includes(token) ? "month" : "weekday";
      return date.toLocaleDateString(lang, { timeZone: "UTC", [part]: "Fl".includes(token) ? "long" : "short" });
    }
    return tokens[token] ?? token;
  });
}

function display(ctx: Ctx, fields: FieldDef[], values: Values): HtmlString {
  const appUrl = ctx.req.appUrl;
  function single(f: FieldDef, item: unknown): HtmlString {
    const obj = item && typeof item === "object" ? item as Values : {};
    if (f.type === "icon_picker") {
      if (obj.type === "media_library" && Number(obj.value) > 0) return html`<img loading=lazy src="${appUrl}dbFile/${Number(obj.value)}/" alt="">`;
      if (obj.type === "url" && /^https?:\/\//i.test(String(obj.value))) return html`<img loading=lazy src="${obj.value}" alt="">`;
      return html`${obj.value}`;
    }
    if (["date_picker", "date_time_picker", "time_picker"].includes(f.type)) return html`${dateLabel(f, String(item), ctx.lang)}`;
    if (f.type === "wysiwyg") return html.raw(sanitizeHtml(String(item)));
    if (["gallery", "image", "file"].includes(f.type) && Number.isSafeInteger(Number(item)) && Number(item) > 0) {
      const src = appUrl + "dbFile/" + Number(item) + "/";
      return f.type === "file" ? html`<a href="${src}">${f.label}</a>` : html`<img loading=lazy src="${src}" alt="">`;
    }
    if (f.type === "true_false") return html`${Number(item) ? f.ui_on_text || "✓" : f.ui_off_text || "—"}`;
    const url = f.type === "link" ? obj.url : f.type === "url" ? item : "";
    if (typeof url === "string" && /^(https?:\/\/|\/)/i.test(url)) return html`<a href="${url}">${obj.title || url}</a>`;
    if (typeof item === "object") return html`${obj.address ?? obj.title}`;
    return html`${f.choices?.[String(item)] ?? item}`;
  }
  const entries = (defs: FieldDef[], data: Values, context: Values) => {
    const scope = contextFor(defs, data, context);
    const result = new Map<FieldDef, HtmlString>();
    for (const f of defs) {
      if (!matches(f.conditional_logic, scope)) continue;
      if (f.type === "clone") {
        const content = entries(f.sub_fields ?? [], data, scope);
        if (content.size && f.display === "group") result.set(f, list(content));
        else for (const [child, item] of content) result.set(child, item);
        continue;
      }
      const value = data[f.name] ?? f.default_value;
      if (!f.name || f.type === "password" || value == null || value === "") continue;
      const items = (Array.isArray(value) ? value : [value]).filter(v => v != null && v !== "");
      if (!items.length) continue;
      const children = f.sub_fields ?? [];
      if (f.type === "repeater" && (!f.layout || f.layout === "table")) {
        const rows = items.map(row => entries(children, row, scope));
        const columns = children.flatMap(field => field.type === "clone" && field.display !== "group"
          ? valueFields(field.sub_fields ?? []) : [field]).filter(field => rows.some(row => row.has(field)));
        if (!columns.length) continue;
        result.set(f, html`<div class=-rows><table aria-label="${f.label}">
          <thead><tr>${columns.map(col => html`<th scope=col>${col.label}`)}</tr></thead>
          <tbody>${rows.map(row => html`<tr>${columns.map(col => html`<td>${row.get(col)}`)}</tr>`)}</tbody>
        </table></div>`);
        continue;
      }
      if (f.type === "flexible_content") {
        const layouts = Object.values(f.layouts ?? {});
        const blocks = items.map(row => {
          const layout = layouts.find(l => l.name === row.acf_fc_layout);
          if (!layout) return "";
          const content = entries(layout.sub_fields ?? [], row, scope);
          if (!content.size) return "";
          return html`<li><strong>${layout.label}</strong> ${content.size === 1 ? content.values().next().value : list(content)}</li>`;
        });
        result.set(f, html`<ol>${blocks}</ol>`);
        continue;
      }
      if (f.type === "group" || f.type === "repeater") {
        result.set(f, html`${items.map(row => list(entries(children, row, scope)))}`);
        continue;
      }
      const content = items.map(item => single(f, item));
      result.set(f, f.type === "gallery" ? html`<div class=-gallery>${content}</div>` : html.join(content, ", "));
    }
    return result;
  };
  const list = (pairs: Map<FieldDef, HtmlString>): HtmlString => html`<dl class=-list>
    ${Array.from(pairs, ([f, value]) => html`<dt>${f.label}</dt><dd>${value}</dd>`)}
  </dl>`;
  return list(entries(fields, values, {}));
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Values }) {
  const options = node.settings.options();
  const edit = !options && await node.edit();
  const key = String(node.settings.group() || "").trim();
  const block = String(node.settings.block() || "");
  const page = options ? node : await node.page();
  const owner = block && !node.settings.usePostMeta() ? node.id : page.id;
  let paired = false;
  let name = "";
  if (block) {
    try {
      const parsed = JSON.parse(block);
      paired = !!parsed?.blockName;
      name = parsed?.blockName || parsed?.name;
    } catch { /* Invalid block settings should not hide the fields. */ }
  }
  const multiple = name && !options;
  const type = multiple ? sql`UNION ALL SELECT NULL, NULL, NULL, NULL, post_type FROM wp_acf_post WHERE page_id = ${page.id}` : sql``;
  const fields = options ? sql`` : sql`UNION ALL SELECT group_slug, NULL, NULL, field_key, value
    FROM wp_field_value WHERE page_id = ${owner} ${multiple ? sql`` : sql`AND group_slug = ${key}`}`;
  const selected = multiple ? sql`slug = ${key} OR slug IN (SELECT group_slug FROM wp_field_value WHERE page_id = ${owner})` : sql`slug = ${key}`;
  const rows = key ? await node.app.db.query`SELECT slug, fields_json, options_json, NULL AS field_key, NULL AS value FROM wp_field_group
    WHERE ${selected} OR EXISTS (SELECT 1 FROM wp_field_group WHERE (${selected}) AND fields_json LIKE ${'%"type":"clone"%'}) ${fields} ${type}` : [];
  const definitions = rows.filter(row => row.fields_json != null);
  const stored = Object.groupBy(rows.filter(row => row.field_key != null), row => String(row.slug));
  const postType = String(rows.find(row => row.slug == null)?.value || (page.vs.visible ? "page" : "post"));
  const groups = expand(definitions.map(row => JSON.parse(String(row.fields_json))), multiple ? undefined : key)
    .filter(g => g.key === key || stored[g.key] && matchesBlock(g, name, postType));
  const children = paired ? await Promise.all((await node.conts()).map(child => child.html())) : [];
  if (!groups.length) return html.async`${edit ? html.async`<div class=wp-acf>${node.app.t`Select an ACF field group in block settings.`}</div>` : ""}${children}`;
  if (edit) ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.acf/pub/editor.mjs");
  const sections = [];
  for (const group of groups) {
    const values: Values = options
      ? JSON.parse(String(definitions.find(row => row.slug === key)?.options_json))[optionStorage(node.settings.post_id())] ?? {}
      : Object.fromEntries((stored[group.key] ?? []).map(row => [row.field_key, JSON.parse(String(row.value))]));
    if (edit && (vars.group ?? key) === group.key && typeof vars.acf === "string") {
      const submitted = JSON.parse(vars.acf);
      validate(group.fields, submitted);
      const next = Object.fromEntries(valueFields(group.fields).filter(f => f.name && Object.hasOwn(submitted, f.name)).map(f => [f.name, submitted[f.name]]));
      await setPageFields(node.app, owner, group.key, next);
      for (const [name, value] of Object.entries(next)) values[name] = value;
    }
    sections.push(html.async`
      ${display(ctx, group.fields, values)}
      ${edit ? html.async`<details><summary>${node.app.t`Edit`} · ${group.title}</summary>
        <form method=post>${node.cms.formFields(node)}<input type=hidden name=group value="${group.key}">
          <wp-acf-fields data-group="${JSON.stringify(group)}" data-values="${JSON.stringify(values)}"></wp-acf-fields>
          <button>${node.app.t`Save fields`}</button>
        </form></details>` : ""}`);
  }
  return html.async`<section class="wp-acf u2-width">${sections}${children}</section>`;
}

export const cms = { node: { render, settingsSchema, css: ["pub/main.css"] } };

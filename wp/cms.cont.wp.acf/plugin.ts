import { html, sql } from "@qino/qino";
import { sanitizeHtml, WRITE } from "@qino/qino/cms";

import { contextFor, expand, fieldChanges, loadTerms, matches, matchesBlock, saveRelationships, saveTerms, valueFields } from "../wp.acf/fields.ts";
import { taxonomySlug } from "../wp.acf/pub/rules.mjs";
import { definitions, optionStorage, setPageFields } from "../wp.acf/mod.ts";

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

function display(ctx: Ctx, fields: FieldDef[], values: Values, terms: Values[]): HtmlString {
  const appUrl = ctx.req.appUrl;
  function single(f: FieldDef, item: unknown): HtmlString {
    const obj = item && typeof item === "object" ? item as Values : {};
    if (f.type === "taxonomy" && ctx.app.modules.get("wp.taxonomy")) {
      const tax = taxonomySlug(String(f.taxonomy || "category"));
      const term = terms.find(t => t.taxonomy === tax && String(t.id) === String(item));
      if (term) return html`${term.name}`;
      ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.acf/pub/terms.mjs");
      return html`<wp-acf-term data-taxonomy="${tax}" data-id="${item}">…</wp-acf-term>`;
    }
    if (["relationship", "post_object", "page_link"].includes(f.type) && /^[1-9]\d*$/.test(String(item))) {
      ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.acf/pub/links.mjs");
      return html`<wp-acf-page data-id="${item}"><a href="${appUrl}?cmspid=${item}&amp;lang=${ctx.lang}">${f.label}</a></wp-acf-page>`;
    }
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
    const url = f.type === "link" ? obj.url : f.type === "url" || f.type === "page_link" ? item : "";
    if (typeof url === "string" && /^(https?:\/\/|\/)/i.test(url)) return html`<a href="${url}">${obj.title || url}</a>`;
    if (typeof item === "object") return html`${obj.address ?? obj.title}`;
    return html`${f.choices?.[String(item)] ?? item}`;
  }
  const entries = (defs: FieldDef[], data: Values, context: Values) => {
    const scope = contextFor(defs, data, context);
    const result = new Map<FieldDef, HtmlString>();
    let hidden = false;
    for (const f of defs) {
      if (f.type === "tab" || f.type === "accordion") {
        hidden = !matches(f.conditional_logic, scope);
        if (!hidden) result.set(f, html``);
        continue;
      }
      if (hidden || !matches(f.conditional_logic, scope)) continue;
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
      if (f.type === "repeater" && (!f.layout || f.layout === "table") && children.every(child => child.name)) {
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
  function list(pairs: Map<FieldDef, HtmlString>): HtmlString {
    const result: HtmlString[] = [];
    let tabs: HtmlString[] = [];
    let section: FieldDef | undefined;
    let items: HtmlString[] = [];
    function flush() {
      if (!items.length) return;
      const content = html`<dl class=-list>${items}</dl>`;
      if (section?.type === "tab") tabs.push(html`<h4>${section.label}</h4><article>${content}</article>`);
      else if (section) result.push(html`<details${Number(section.open) ? " open" : ""}><summary>${section.label}</summary>${content}</details>`);
      else result.push(content);
      items = [];
    }
    function endTabs() {
      if (tabs.length) result.push(html`<u2-tabs>${tabs}</u2-tabs>`);
      tabs = [];
    }
    for (const [f, value] of pairs) {
      if (f.type === "tab" || f.type === "accordion") {
        flush();
        if (f.type !== "tab" || Number(f.endpoint)) endTabs();
        section = f.type === "accordion" && Number(f.endpoint) ? undefined : f;
      } else items.push(html`<dt>${f.label}</dt><dd>${value}</dd>`);
    }
    flush();
    endTabs();
    return html`${result}`;
  }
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
  const type = multiple ? sql`UNION ALL SELECT NULL, NULL, NULL, NULL, post_type, NULL FROM wp_acf_post WHERE page_id = ${page.id}` : sql``;
  const fields = options ? sql`` : sql`UNION ALL SELECT group_slug, NULL, NULL, field_key, value, NULL
    FROM wp_field_value WHERE page_id = ${owner} ${multiple ? sql`` : sql`AND group_slug = ${key}`}`;
  const selected = multiple ? sql`slug = ${key} OR slug IN (SELECT group_slug FROM wp_field_value WHERE page_id = ${owner})` : sql`slug = ${key}`;
  const hasTerms = !options && node.app.modules.get("wp.taxonomy");
  const assigned = hasTerms ? sql`UNION ALL SELECT t.taxonomy, NULL, NULL, NULL, t.name, t.id
    FROM wp_term_node n JOIN wp_term t ON t.id = n.term_id WHERE n.page_id = ${page.id}
    AND EXISTS (SELECT 1 FROM wp_field_group WHERE (${selected}) AND (fields_json LIKE ${'%"type":"taxonomy"%'} OR fields_json LIKE ${'%"type":"clone"%'}))` : sql``;
  const savingPage = edit && !block && typeof vars.acf === "string";
  const dependencies = savingPage ? sql`OR fields_json LIKE ${'%"bidirectional_target"%'}` : sql``;
  const rows = key ? await node.app.db.query`SELECT slug, fields_json, options_json, NULL AS field_key, NULL AS value, NULLIF(0, 0) AS term_id FROM wp_field_group
    WHERE ${selected} OR EXISTS (SELECT 1 FROM wp_field_group WHERE (${selected}) AND (fields_json LIKE ${'%"type":"clone"%'} ${dependencies})) ${fields} ${type} ${assigned}` : [];
  const terms = rows.filter(row => row.term_id != null).map(row => ({ id: row.term_id, taxonomy: row.slug, name: row.value }));
  const definitions = rows.filter(row => row.fields_json != null);
  const stored = Object.groupBy(rows.filter(row => row.field_key != null), row => String(row.slug));
  const postType = String(rows.find(row => row.slug == null)?.value || (page.vs.visible ? "page" : "post"));
  const items = definitions.map(row => JSON.parse(String(row.fields_json)));
  const groups = expand(items, multiple ? undefined : key)
    .filter(g => g.key === key || stored[g.key] && matchesBlock(g, name, postType));
  const children = paired ? await Promise.all((await node.conts()).map(child => child.html())) : [];
  if (!groups.length) return html.async`${edit ? html.async`<div class=wp-acf>${node.app.t`Select an ACF field group in block settings.`}</div>` : ""}${children}`;
  if (edit) ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.acf/pub/editor.mjs");
  const sections = [];
  for (const group of groups) {
    const values: Values = options
      ? JSON.parse(String(definitions.find(row => row.slug === key)?.options_json))[optionStorage(node.settings.post_id())] ?? {}
      : Object.fromEntries((stored[group.key] ?? []).map(row => [row.field_key, JSON.parse(String(row.value))]));
    if (hasTerms) loadTerms(group.fields, values, terms);
    if (edit && (vars.group ?? key) === group.key && typeof vars.acf === "string") {
      const next = fieldChanges(ctx, group.fields, values, JSON.parse(vars.acf));
      await node.app.db.transaction(async () => {
        await saveTerms(ctx, page.id, [{ fields: group.fields, next }]);
        await setPageFields(node.app, owner, group.key, next);
        if (savingPage) await saveRelationships(ctx, page.id, items, [{ key: group.key, current: values, next }]);
      });
      for (const [name, value] of Object.entries(next)) values[name] = value;
    }
    sections.push(html.async`
      ${display(ctx, group.fields, values, terms)}
      ${edit ? html.async`<details><summary>${node.app.t`Edit`} · ${group.title}</summary>
        <form method=post>${node.cms.formFields(node)}<input type=hidden name=group value="${group.key}">
          <wp-acf-fields data-group="${JSON.stringify(group)}" data-values="${JSON.stringify(values)}"></wp-acf-fields>
          <button>${node.app.t`Save fields`}</button>
        </form></details>` : ""}`);
  }
  const source = edit && owner === page.id ? html` data-page="${page.id}" data-group="${key}"` : "";
  return html.async`<section class="wp-acf u2-width"${source}>${sections}${children}</section>`;
}

async function api(node: Node, vars: Values) {
  if (vars.do !== "groups" || await node.access() < WRITE) return [];
  const items = await definitions(node.app);
  const pages = items.filter(p => p.key.startsWith("ui_options_page_") && p.active !== false);
  return items.filter(g => g.fields && g.active !== false).map(group => ({
    key: group.key,
    title: group.title,
    optionsOnly: !!group.location?.length && group.location.every(and => and.some(rule => rule.param === "options_page" && rule.operator === "==")),
    options: pages.filter(page => group.location?.length && matches(group.location, { options_page: page.menu_slug }))
      .map(page => ({ title: page.title, post_id: optionStorage(page.post_id) })),
  }));
}

export const cms = { node: { render, settingsSchema, css: ["pub/main.css"], widget: "pub/widget.js", api } };

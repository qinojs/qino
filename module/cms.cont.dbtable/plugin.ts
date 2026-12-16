// A database table as a list: search, filters, order, pages, edit in place, new rows, copy,
// delete, export; a row links to its detail page. The table, its fields (along references into
// other tables too) and what each field allows are set in the node's widget, by a superuser.
import { isDeepStrictEqual } from "node:util";

import { AccessError, csv, getCtx, header, hee, html, isTrustedOrigin, Output, requestStorage, safeEqual, sql, xlsx } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import { childrenOf, columns, parentOf, placeholder, Query, setState, state, stepTo, typeOf } from "./lib/query.ts";
import { show, toDb, TYPES } from "./lib/types.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Field } from "./lib/query.ts";

const NAME = "cms.cont.dbtable";

const flag = (description: string) => ({ type: "boolean", description });
export const settingsSchema = {
  properties: {
    table: { type: "string", description: "The table listed." },
    where: { type: "string", description: "An SQL condition every row of the list meets (trusted: only superusers set it)." },
    limit: { type: "integer", default: 20, description: "Rows per page." },
    order: { type: "string", description: "Default order: field names, each optionally followed by DESC, separated by comma." },
    search: { type: "string", description: "Search text a user starts with." },
    search_reset: flag("Each visit starts with the default search."),
    delete: flag("Rows can be deleted."),
    copy: flag("Rows can be copied."),
    export: flag("The list can be downloaded as an Excel file."),
    detail_page: { type: "string", description: "Page (id or URL) a row links to, with its key as `?id=`." },
    field_order: { type: "string", description: "Comma-separated field names defining their order." },
    fields: {
      description: "The fields — each a column of the list, unless fixed —, keyed by name.",
      additionalProperties: {
        properties: {
          path: { type: "string", description: "The column; along references `ref_id.column`, or of one row pointing here `table-ref_id.column`. Default: the name." },
          type: { type: "string", enum: TYPES, description: "How it shows and is edited. Default: from the column." },
          edit: flag("Editable in the list."),
          insert: flag("Asked for when adding a row."),
          search: flag("The search looks into it."),
          sort: flag("The list can be sorted by it."),
          filter: flag("Offers a filter."),
          fix: flag("Only rows with the default value; new rows get it. The field does not show."),
          default: { type: "string", description: "Value of a new row. `{user}`: the user, `{id}`: the page's `?id=`." },
          width: { type: "string", description: "Column width; a bare number is px." },
          link: { type: "string", description: "Page (id or URL) the value links to, as `?id=`." },
          choices: { type: "string", description: "For select: one per line, `value=Label` or just the value." },
          ref_label: { type: "string", description: "For reference: column or SQL expression naming the row pointed to (trusted)." },
          ref_where: { type: "string", description: "SQL condition (trusted). For reference: on the rows offered. For a row pointing here: which ones count." },
          ref_order: { type: "string", description: "For a row pointing here: SQL order, the first one is taken (trusted)." },
          size: { type: "string", description: "For image: `width x height` in px, e.g. 30x20." },
          cut: { type: "integer", description: "For textarea: characters shown in the list." },
        },
      },
    },
  },
};

/** What the list reaches and allows: for superusers to set, since it opens any table. */
const CONFIG = ["table", "where", "fields", "delete", "copy", "export"];

/** A user's search, order and filters per list. */
export const ctxSettingsSchema = { properties: { nodes: { additionalProperties: { type: "string" } } } };

const label = async (node: Node, f: Field) => (await node.showText(f.name + "_title")).plain().trim() || f.name;
const pageUrl = async (node: Node, link: string) => /^\d+$/.test(link) ? (await node.cms.node(Number(link))).url() : link;
/** `url` with `id=` in its query — before an #anchor, which a content node's url ends in. */
const withId = (url: string, id: unknown) => {
  const [path, hash] = url.split("#", 2);
  return `${path}${path.includes("?") ? "&" : "?"}id=${encodeURIComponent(String(id ?? ""))}${hash ? "#" + hash : ""}`;
};
const width = (v: string) => /^\d+(\.\d+)?$/.test(v.trim()) ? v.trim() + "px" : v.trim().replace(/[;{}<>"]/g, "");
const icon = (name: string, title: string) => `<u2-ico icon=${name} title="${hee(title)}">${hee(title)}</u2-ico>`;

/** The query as the current user narrowed it. */
const query = async (node: Node, ctx: Ctx, id?: unknown) => Query.of(node, { user: await state(ctx, node), id: id ?? ctx.req.query.id });

/** Where a page of the list stands: the page, of how many, of how many rows. */
type Paging = { page: number; pages: number; total: number; limit: number };

async function paging(node: Node, q: Query, page: unknown): Promise<Paging> {
  const limit = Number(q.settings.limit) || 20, total = await q.count(node.db);
  const pages = Math.max(1, Math.ceil(total / limit));
  return { page: Math.min(pages, Math.max(1, Number(page) || 1)), pages, total, limit };
}

/** The pager: above the list and outside its part, so it stays in place as the list reloads and keeps the focus; the list tells it where it stands. */
const pager = (node: Node, { page, pages, total }: Paging) => html.async`<div class=-pager ${pages < 2 ? "hidden" : ""}>
	<u2-pagination total=${pages} current=${page}></u2-pagination>
	<span>${node.app.t.in(NAME)`Total`}: <span class=-total>${total}</span></span>
</div>`;

/** The part: a page of the list's rows. */
async function list(node: Node, { ctx, vars }: { ctx: Ctx; vars: Record<string, unknown> }) {
  const q = await query(node, ctx, vars.id);
  return q ? table(node, q, await paging(node, q, vars.page)) : "";
}

async function table(node: Node, q: Query, { page, pages, total, limit }: Paging) {
  const t = node.app.t.in(NAME), edit = await node.edit();
  const fields = q.shown(), detailPage = String(q.settings.detail_page ?? "");
  const detailUrl = detailPage ? await pageUrl(node, detailPage) : "";
  const del = q.settings.delete && q.primary ? `<td class=-action><button type=button class=u2-unstyle data-do=delete>${icon("delete", await t`Delete`)}</button>` : "";
  const copy = q.settings.copy && q.primary?.autoIncrement ? `<td class=-action><button type=button class=u2-unstyle data-do=copy>${icon("content_copy", await t`Copy`)}</button>` : "";
  const open = detailUrl ? icon("open_in_new", await t`Open`) : "";
  const actions = [del, copy, open].filter(Boolean).length;

  const linkUrls = new Map<Field, string>();
  let head = "";
  for (const f of fields) {
    if (f.str("link")) linkUrls.set(f, await pageUrl(node, f.str("link")));
    const text = await node.showText(f.name + "_title");
    const sort = f.is("sort") ? ` data-sort aria-sort=${q.sortedBy?.[0] === f.name ? (q.sortedBy[1] === "DESC" ? "descending" : "ascending") : "none"}` : "";
    const style = f.str("width") ? ` style="width:${width(f.str("width"))}"` : "";
    head += `<th data-f="${hee(f.name)}"${sort}${style}>` + (edit ? `<span contenteditable cmstxt=${text.id}>${text.plain().trim() ? text : hee(f.name)}</span>` : hee(text.plain().trim() || f.name));
  }
  if (actions) head += `<th colspan=${actions}>`;

  let body = "";
  for (const row of await q.rows(node.db, { limit, offset: (page - 1) * limit })) {
    // the whole row leads to its detail page; the link in its last cell says so to screen readers
    const href = detailUrl ? withId(detailUrl, row.__id) : "";
    body += `<tr data-row="${hee(row.__id)}"${href ? ` u2-href="${hee(href)}"` : ""}>`;
    for (const f of fields) {
      const cell = await show(f, row[f.name], node.app, f.is("edit"));
      const link = linkUrls.get(f);
      body += "<td>" + (link ? `<a href="${hee(withId(link, row[f.name]))}">${cell}</a>` : cell);
    }
    // buttons: a click on them is not one on the row's link
    body += del + copy + (href ? `<td class=-action><a href="${hee(href)}">${open}</a>` : "");
  }
  return html.raw(`<div class=-scroll data-page=${page} data-pages=${pages} data-total=${total}><table class=u2-table>
	<thead><tr>${head}
	<tbody>${body}
</table></div>`);
}

/** The fields asked for when adding a row, with their defaults. */
async function insert(node: Node, { ctx, vars }: { ctx: Ctx; vars: Record<string, unknown> }) {
  const q = await query(node, ctx, vars.id);
  if (!q) return "";
  let fields = "";
  for (const f of q.shown("insert")) {
    if (!f.own) continue;
    fields += `<tr><th>${hee(await label(node, f))}<td>${await show(f, placeholder(f.str("default"), vars.id), node.app, true)}`;
  }
  return html.raw(`<table class=u2-table>${fields}</table>`);
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  u2.assets(ctx, ["class/table/table.css", "class/card/card.css", "class/unstyle/unstyle.css", "el/ico/ico.js", "el/ico/ico.css", "el/pagination/pagination.js", "el/pagination/pagination.css", "attr/href/href.js"]);
  if (node.settings.search_reset()) await setState(ctx, node, (s) => delete s.search);
  const q = await query(node, ctx);
  const t = node.app.t.in(NAME);
  if (!q) return html.async`<div class=u2-card><div>${t`Choose the table in the widget.`}</div></div>`;
  const user = await state(ctx, node), page = await paging(node, q, 1);

  // the filters sit in a popover behind one button, which counts the set ones
  let filters = "", set = 0;
  for (const f of q.shown("filter")) {
    const value = user.filters?.[f.name] ?? "";
    const values = await q.values(node.db, f, 30);
    const attrs = `data-filter="${hee(f.name)}"`;
    if (value) set++;
    filters += `<label><span>${hee(await label(node, f))}</span><span class=-in>${values
      ? `<select ${attrs}><option value="">${hee(await t`all`)}${values.map((v) =>
        `<option${String(v ?? "") === value ? " selected" : ""}>${hee(v)}`).join("")}</select>`
      : `<input type=${f.type === "date" ? "date" : "search"} ${attrs} value="${hee(value)}">`
    }<button type=button class=u2-unstyle data-clear title="${hee(await t`Reset`)}"${value ? "" : " hidden"}><u2-ico icon=close>✕</u2-ico></button></span></label>`;
  }
  const pop = `dbtable-filter-${node.id}`;
  if (filters) filters = `<button type=button popovertarget=${pop}>${hee(await t`Filter`)}<span class=-count>${set ? ` (${set})` : ""}</span></button>
		<div popover id=${pop} class="u2-card -filter">
			<h3>${hee(await t`Filter`)}</h3>
			<div class=-fields>${filters}</div>
			<div class=-foot><button type=button data-reset>${hee(await t`Reset`)}</button><button type=button popovertarget=${pop} popovertargetaction=hide>${hee(await t`ok`)}</button></div>
		</div>`;
  const search = q.shown("search").length
    ? html`<input type=search class=-search placeholder="${await t`search`}…" value="${user.search ?? q.settings.search}">` : "";
  const exportUrl = ctx.req.url.toURL();
  exportUrl.search = "";
  exportUrl.searchParams.set("dbtable_export", String(node.id));
  const id = ctx.req.query.id;
  if (id) exportUrl.searchParams.set("id", id);

  return html.async`<div class=u2-card data-id="${id}">
	${node.cms.text(node, "title", { tag: "h2", class: "-head" })}
	<div class=-tools>
		${search}
		${html.raw(filters)}
		${q.shown("insert").some((f) => f.own) ? html.async`<button type=button class=-new>${t`New`}</button>` : ""}
		${q.settings.export ? html.async`<a href="${exportUrl.pathname + exportUrl.search}" download>${t`Export`}</a>` : ""}
	</div>
	${pager(node, page)}
	<div cms-part=list>${table(node, q, page)}</div>
</div>`;
}

/** What the list asks, and the widget. Who may see the list may use it, as the fields allow; the
 *  widget's questions need editing rights, setting the list up a superuser. */
export async function api(node: Node, vars: Record<string, unknown>) {
  const app = node.app, db = node.db, ctx = getCtx();
  if (["tables", "table", "columns", "add", "remove", "sql"].includes(String(vars.do))) return widgetApi(node, vars);

  const q = await Query.of(node, { id: vars.id });
  if (!q) return { error: "not configured" };
  const field = (name: unknown) => q.fields.get(String(name));
  // a file field holds an id: only an upload sets it (see route), so no one points it at a file they don't own
  const isFile = (f: Field) => ["image", "file"].includes(f.type);
  const key = q.primary ? sql.id(q.primary.name) : undefined;
  // a row is only touched while the list reaches it
  const reached = async () => key && await q.row(db, vars.row);

  switch (vars.do) {
    case "update": {
      const f = field(vars.field);
      if (!f?.own || !f.is("edit") || isFile(f) || !await reached()) return { error: "not editable" };
      const value = toDb(f, String(vars.value ?? ""));
      if (value !== undefined) await db.exec`UPDATE ${sql.id(q.table)} SET ${sql.id(f.column.name)} = ${value} WHERE ${key} = ${vars.row}`;
      const row = await q.row(db, vars.row);
      return { value: row?.[f.name] };
    }
    case "clear": {
      const f = field(vars.field);
      if (!f?.own || !f.is("edit") || !isFile(f) || !await reached()) return { error: "not editable" };
      const old = await db.one`SELECT ${sql.id(f.column.name)} FROM ${sql.id(q.table)} WHERE ${key} = ${vars.row}`;
      if (Number(old)) await (await app.dbFiles.file(Number(old))).remove();
      await db.exec`UPDATE ${sql.id(q.table)} SET ${sql.id(f.column.name)} = ${f.column.nullable ? null : 0} WHERE ${key} = ${vars.row}`;
      return { done: true };
    }
    case "insert": {
      if (!q.shown("insert").some((f) => f.own)) return { error: "not insertable" };
      const values: Record<string, unknown> = {};
      for (const f of q.fields.values()) {
        if (!f.own) continue;
        if (f.is("fix")) values[f.column.name] = placeholder(f.str("default"), vars.id);
        else if (f.is("insert") && f.str("default")) values[f.column.name] = toDb(f, String(placeholder(f.str("default"), vars.id)));
      }
      for (const [name, v] of Object.entries((vars.values ?? {}) as Record<string, unknown>)) {
        const f = field(name);
        if (!f?.own || !f.is("insert") || f.is("fix") || isFile(f)) continue;
        const value = toDb(f, String(v ?? ""));
        if (value !== undefined) values[f.column.name] = value;
      }
      return { id: await db.table(q.table).insert(values) };
    }
    case "copy": {
      if (!q.settings.copy || !q.primary?.autoIncrement || !await reached()) return { error: "not copyable" };
      const { [q.primary.name]: _, ...copy } = (await db.row`SELECT * FROM ${sql.id(q.table)} WHERE ${key} = ${vars.row}`)!;
      return { id: await db.table(q.table).insert(copy) };
    }
    case "delete": {
      if (!q.settings.delete || !await reached()) return { error: "not deletable" };
      await db.exec`DELETE FROM ${sql.id(q.table)} WHERE ${key} = ${vars.row}`;
      return { done: true };
    }
    case "order": {
      const f = field(vars.field);
      if (!f?.is("sort")) return { error: "not sortable" };
      const current = (await Query.of(node, { user: await state(ctx, node), id: vars.id }))?.sortedBy;
      const dir = current?.[0] === f.name && current[1] === "ASC" ? "DESC" : "ASC";
      await setState(ctx, node, (s) => s.order = `${f.name} ${dir}`);
      return { order: dir };
    }
    case "search":
      await setState(ctx, node, (s) => s.search = String(vars.value ?? ""));
      return { done: true };
    case "filter": {
      if (!field(vars.field)?.is("filter")) return { error: "no filter" };
      await setState(ctx, node, (s) => (s.filters ??= {})[String(vars.field)] = String(vars.value ?? ""));
      return { done: true };
    }
  }
  return { error: "unknown action" };
}

/** The widget's questions: tables, their columns (with where references lead), adding and removing
 *  fields, and the resulting SQL. */
async function widgetApi(node: Node, vars: Record<string, unknown>) {
  if (await node.access() < 2) return { error: "no access" };
  const superuser = !!getCtx().user?.superuser;
  if (vars.do === "tables" && !superuser) return { tables: [], types: [] }; // the widget offers what is left
  if (!superuser) return { error: "no access" };
  const app = node.app, tables = await app.db.listTables();
  switch (vars.do) {
    case "tables":
      return { superuser, tables, types: TYPES };
    case "table": {
      // the fields were columns of the old table: they go, their labels with them
      const table = String(vars.table ?? "");
      if (table && !tables.includes(table)) return { error: "unknown table" };
      for (const name in JSON.parse(String(node.vs.settings || "{}")).fields ?? {}) await node.textDelete(name + "_title");
      await node.settings.fields({});
      await node.settings.field_order("");
      await node.settings.table(table);
      return { table };
    }
    case "columns": {
      const table = String(vars.table ?? "");
      if (!tables.includes(table)) return { error: "unknown table" };
      return {
        columns: (await columns(app, table)).map((c) => ({ name: c.name, type: c.type, primary: c.primary, parent: parentOf(app, table, c.name, tables) })),
        children: childrenOf(app, table, tables),
      };
    }
    case "add": {
      // `path` from the listed table along references; its name: the column's, made unique
      const path = String(vars.path ?? "");
      const fields = node.settings.fields;
      const q = await Query.of(node);
      if (!q || !/^\w+([.-]\w+)*$/.test(path)) return { error: "invalid path" };
      let table = q.table;
      const parts = path.split(".");
      for (const ref of parts.slice(0, -1)) table = stepTo(app, table, ref, tables) ?? "";
      const column = (await columns(app, table)).find((c) => c.name === parts.at(-1));
      if (!column) return { error: "unknown column" };
      let name = parts.at(-1)!;
      for (let i = 2; name in fields; i++) name = `${parts.at(-1)}_${i}`;
      const own = parts.length === 1, type = typeOf(column);
      await fields[name]({
        ...parts.length > 1 || name !== path ? { path } : {}, type,
        edit: own && !column.primary, search: ["text", "textarea"].includes(type) || column.primary,
        sort: true,
      });
      const order = String(node.settings.field_order() ?? "");
      await node.settings.field_order(order ? `${order},${name}` : name);
      // the label is a text like any other, so it can be translated later
      await node.text(name + "_title", getCtx().lang, parts.at(-1));
      return { name };
    }
    case "remove": {
      const name = String(vars.name ?? "");
      // written, not `delete`d: a delete cannot be awaited, and the next write would abort it
      const { [name]: _, ...rest } = JSON.parse(String(node.vs.settings || "{}")).fields ?? {};
      await node.settings.fields(rest);
      const order = String(node.settings.field_order() ?? "").split(",").filter((n) => n && n !== name).join(",");
      await node.settings.field_order(order);
      await node.textDelete(name + "_title");
      return { name };
    }
    case "sql": {
      const q = await Query.of(node, { id: vars.id });
      if (!q) return { sql: "" };
      return { sql: q.select({ limit: Number(q.settings.limit) || 20 }).parts.map((p) =>
        "text" in p ? p.text : "id" in p ? `\`${p.id}\`` : JSON.stringify(p.param)).join("") };
    }
  }
}

/** A file for an image or file field (`?dbtable_upload=<node>&row=&field=&id=`, POST), and the list
 *  as Excel file (`?dbtable_export=<node>&id=`, `&format=csv` for machines), for nodes of the module `name`. */
export function route(app: App, ctx: Ctx, name = NAME) {
  if (!ctx.req.url.search) return;
  const query = ctx.req.query;
  const id = Number(query.dbtable_upload) || Number(query.dbtable_export);
  if (id) return handleRoute(app, ctx, name, id);
}

async function handleRoute(app: App, ctx: Ctx, name: string, id: number) {
  const query = ctx.req.query;
  const node = await cmsOf(app).node(id);
  if (node.module?.name !== name || !await node.isReadable()) return;
  if (Number(query.dbtable_export)) {
    const q = await Query.of(node, { user: await state(ctx, node), id: query.id });
    if (!q?.settings.export) return;
    const fields = q.shown();
    const rows: unknown[][] = [await Promise.all(fields.map((f) => label(node, f)))];
    for (const r of await q.rows(node.db)) rows.push(fields.map((f) => r[f.name] ?? ""));
    const title = (await (await node.page()).showTitle()).plain() || "export";
    const day = new Date().toISOString().slice(0, 10);
    const asCsv = query.format === "csv";
    const type = asCsv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    throw new Output(asCsv ? csv(rows) : await xlsx(rows), {
      headers: [["Content-Type", type], header.contentDisposition("attachment", `${title}_${day}.${asCsv ? "csv" : "xlsx"}`)],
    });
  }

  if (ctx.req.method !== "POST") return;
  if (!isTrustedOrigin(ctx.req) || !safeEqual(ctx.req.headers.get("x-csrf-token") ?? "", ctx.csrfToken)) throw new Output("csrf", { status: 403 });
  const q = await Query.of(node, { id: query.id });
  const f = q?.fields.get(String(query.field)), file = await ctx.req.files.file;
  // only a row the list reaches
  if (!q || !f?.own || !f.is("edit") || !["image", "file"].includes(f.type) || !file || !await q.row(node.db, query.row)) {
    throw new Output("not editable", { status: 403 });
  }
  const key = sql.id(q.primary!.name);
  const old = Number(await node.db.one`SELECT ${sql.id(f.column.name)} FROM ${sql.id(q.table)} WHERE ${key} = ${query.row}`);
  // the file keeps its id: whoever points to it still finds it
  const stored = (old ? await (await app.dbFiles.file(old)).exists() : undefined) ?? await app.dbFiles.add();
  await stored.replaceFromUpload(file);
  await stored.access(1); // shown in the list to whoever sees it
  await node.db.exec`UPDATE ${sql.id(q.table)} SET ${sql.id(f.column.name)} = ${Number(stored.id)} WHERE ${key} = ${query.row}`;
  throw new Output("ok");
}

/** Only a superuser changes the CONFIG of nodes of the module `name`; code without a user may. */
export function guard(app: App, signal: AbortSignal, name = NAME) {
  app.db.on("table:update-before", async ({ table, id, data }) => {
    if (String(table) !== "page" || data?.settings === undefined && data?.module === undefined) return;
    const user = requestStorage.getStore()?.user;
    if (!user || user.superuser) return;
    const pageId = Number(table.entryIdValues(id)?.id);
    const row = await app.db.row`SELECT module, settings FROM page WHERE id = ${pageId}`;
    if (!row || (data.module ?? row.module) !== name) return;
    // a node of another module may hold any settings: they count as new when it becomes a list
    const [old, next] = [row.module === name && row.settings, data.settings ?? row.settings].map((v) => JSON.parse(String(v || "{}")));
    if (CONFIG.every((key) => isDeepStrictEqual(old[key], next[key]))) return;
    cmsOf(app).clearCache(pageId); // its settings hold the refused value
    throw new AccessError("Only a superuser sets up what the list reaches");
  }, { signal });
}

export function init(app: App, { signal }: { signal: AbortSignal }) {
  app.on("route", ({ ctx }: { ctx: Ctx }) => route(app, ctx), { signal });
  guard(app, signal);
}

export const cms = {
  node: {
    access: 2,
    render,
    api,
    settingsSchema,
    parts: { list, insert },
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    widget: "pub/widget.js",
  },
};

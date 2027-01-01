// A module's rows as an editable table — most of the shop's backend pages are nothing else. A column
// says what a cell shows and how it is typed in; the page lists its tables, so a request reaches
// only those tables and columns. Key columns are typed in once, when a row is added.
import { html, sql } from "@qino/qino";
import { fromMinor, toMinor } from "@qino/qino/fin";
import { shopT } from "@qino/qino/cms.shop";

import type { App, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export type Column = {
  /** The table's column; none: a cell that only shows (`show`). */
  name?: string;
  label: unknown;
  /** money: minor units shown as major ones. date: unix time, a day in UTC. page: a page's id. */
  type?: "text" | "number" | "money" | "date" | "checkbox" | "select" | "page";
  /** select: value → what it reads; a function where that depends on the row. */
  options?: [string, string][] | ((row?: Row) => [string, string][]);
  /** money: the row's currency. */
  currency?: (row: Row) => string;
  /** date: holds through this day — stored as the moment after it. */
  until?: boolean;
  show?: (row: Row) => unknown;
  /** Not to be changed in this row. */
  locked?: (row: Row) => boolean;
  /** A change here changes other rows too: the table shows anew. */
  reload?: boolean;
};
export type Rows = {
  table: string;
  title: unknown;
  columns: Column[];
  /** What all its rows have in common; new rows get it too. */
  where?: Record<string, unknown>;
  /** Column names; a leading "-" sorts downwards. */
  order?: string[];
  /** Sorts the rows by what no column holds (a name in the reader's language). */
  sort?: (a: Row, b: Row) => number;
  /** Rows are changed, not added or removed. */
  fixed?: boolean;
  /** A row that cannot be removed. */
  keep?: (row: Row) => boolean;
  /** One row: label beside value, however many columns it has. */
  single?: boolean;
  /** Sent along with every change, for the page to find this table again. */
  vars?: Record<string, unknown>;
};

const DAY = 86400;
const LIMIT = 500; // a page stays a page, whatever a shop has
const SEARCH = 20; // rows from which a table is searched rather than read

/** What a cell holds, as an input shows it. */
function shown(column: Column, row: Row): string {
  const value = row[column.name!];
  if (value == null || value === "") return "";
  if (column.type === "money") return String(fromMinor(Number(value), column.currency?.(row) ?? ""));
  if (column.type === "date") return Number(value) ? new Date((Number(value) - (column.until ? 1 : 0)) * 1000).toISOString().slice(0, 10) : "";
  return String(value);
}

/** What was typed in, as the column holds it; empty is none. */
function parsed(column: Column, value: unknown, row: Row): unknown {
  if (column.type === "checkbox") return !!value;
  if (value === "" || value == null) return column.type === "date" ? 0 : null;
  if (column.type === "number" || column.type === "page") return Number(value);
  if (column.type === "money") return Math.round(Number(value) * toMinor(1, column.currency?.(row) ?? "") * 10 ** 6) / 10 ** 6;
  if (column.type === "date") return Date.parse(String(value)) / 1000 + (column.until ? DAY : 0);
  return String(value);
}

export function input(column: Column, row?: Row): HtmlString {
  const name = column.name!, value = row ? shown(column, row) : "";
  const off = row && column.locked?.(row) ? "disabled" : "";
  if (column.type === "checkbox") return html`<input type=checkbox name="${name}" ${off} ${column.reload ? "data-reload" : ""} ${row && Number(row[name]) ? "checked" : ""} aria-label="${column.label}">`;
  if (column.type === "select") {
    const options = typeof column.options === "function" ? column.options(row) : column.options!;
    return html`<select name="${name}" ${off} aria-label="${column.label}">${options.map(([v, label]) => html`<option value="${v}" ${v === value ? "selected" : ""}>${label}`)}</select>`;
  }
  if (column.type === "page") return html`<cms-page-input ${off} name="${name}" value="${value}" aria-label="${column.label}"></cms-page-input>`;
  const type = { number: "number", money: "number", date: "date" }[String(column.type)] ?? "text";
  // a number is short: room for a rate or an amount, not a line of text
  const step = column.type === "number" || column.type === "money" ? html`step=any style="width:7rem"` : "";
  return html`<input type=${type} ${step} ${off} name="${name}" value="${value}" aria-label="${column.label}">`;
}

/** The table: a row saves when a cell changes, the last row adds one. */
export async function renderRows(node: Node, spec: Rows): Promise<HtmlString> {
  const db = node.app.db, t = shopT(node.app), table = db.table(spec.table);
  await table.init();
  const columns = await Promise.all(spec.columns.map(async (c) => ({ ...c, label: await c.label }))); // texts are promises
  const sorted = (spec.order ?? []).map((c) => c[0] === "-" ? sql`${sql.id(c.slice(1))} DESC` : sql.id(c));
  const order = sorted.length ? sql`ORDER BY ${sql.join(sorted)}` : sql``;
  const where = spec.where && table.valuesToFragment(spec.where);
  const filter = where?.parts.length ? sql`WHERE ${where}` : sql``;
  const rows = await db.query`SELECT * FROM ${sql.id(table)} ${filter} ${order} LIMIT ${LIMIT}`;
  if (spec.sort) rows.sort(spec.sort);
  const total = rows.length < LIMIT ? rows.length : Number(await db.one`SELECT COUNT(*) FROM ${sql.id(table)} ${filter}`);
  const cell = (c: Column, row: Row) =>
    c.show ? c.show(row) : c.name! in (table.entryIdValues(row) ?? {}) ? shown(c, row) : input(c, row);
  const body = spec.single
    ? rows.slice(0, 1).map((row) => html.async`<table class=u2-table>
    <tbody data-id="${table.entryId(row)}">${columns.map((c) => html.async`<tr><th>${c.label}<td>${cell(c, row)}`)}
  </table>`)
    : html.async`<div style="overflow:auto; max-height:40rem; padding:0"><table class=u2-table>
    <thead style="position:sticky; top:0"><tr>
      ${columns.map((c) => html`<th>${c.label}`)}
      ${spec.fixed ? "" : html`<th>`}
    <tbody>${rows.map((row) => html.async`<tr data-id="${table.entryId(row)}">
      ${columns.map((c) => html.async`<td>${cell(c, row)}`)}
      ${spec.fixed ? "" : html.async`<td>${spec.keep?.(row) ? "" : html.async`<button type=button class=-remove u2-confirm>${t`Remove`}</button>`}`}`)}
    ${spec.fixed ? "" : html.async`<tfoot><tr class=-add>
      ${columns.map((c) => html`<td>${c.show ? "" : input(c)}`)}
      <td><button type=button class=-create>${t`Add`}</button>`}
  </table></div>`;
  return html.async`<div class=u2-card data-rows="${spec.table}" data-vars="${JSON.stringify(spec.vars ?? {})}">
  <div class=-head>${spec.title}</div>
  ${total > rows.length ? html`<div>${rows.length} / ${total}</div>` : ""}
  ${rows.length > SEARCH ? html.async`<div><input type=search class=-search placeholder="${t`Search`}" aria-label="${t`Search`}"></div>` : ""}
  ${body}
</div>`;
}

/** Whether a row is one of the table's: what all its rows have in common, it has too. */
const isOf = (spec: Rows, row: Row) => Object.entries(spec.where ?? {}).every(([k, v]) => String(row[k]) === String(v));

/** A change from `renderRows`' table (`row`: the changed row's id, beside the page's own `vars`);
 *  undefined if it names none of the page's tables. */
export async function saveRows(node: Node, specs: Rows[], vars: Record<string, unknown>): Promise<{ ok: boolean } | undefined> {
  const spec = specs.find((s) => s.table === vars.table);
  if (!spec) return;
  const table = node.app.db.table(spec.table);
  await table.init();
  if (vars.remove != null) {
    const row = await table.selectByID(String(vars.remove));
    if (spec.fixed || !row || !isOf(spec, row) || spec.keep?.(row)) return { ok: false };
    return { ok: await table.delete(String(vars.remove)) };
  }
  const given = (vars.values ?? {}) as Record<string, unknown>;
  const before = vars.row != null ? await table.selectByID(String(vars.row)) : undefined;
  if (vars.row != null ? !before || !isOf(spec, before) : spec.fixed) return { ok: false };
  const key = new Set(before ? table.primaries.map((f) => f.name) : []);
  const columns = spec.columns.filter((c) => c.name && !key.has(c.name) && c.name in given && !(before && c.locked?.(before)));
  const row = { ...before, ...given, ...spec.where };
  const values = Object.fromEntries(columns.map((c) => [c.name!, parsed(c, given[c.name!], row)]));
  if (Object.values(values).some(Number.isNaN)) return { ok: false }; // no number, no date
  if (before) {
    await table.update(String(vars.row), values);
    return { ok: true };
  }
  if (table.primaries.some((f) => f.name in values && (values[f.name] ?? "") === "")) return { ok: false }; // no key, no row
  // what was left empty takes the column's default
  await table.ensure({ ...Object.fromEntries(Object.entries(values).filter(([, v]) => v != null)), ...spec.where });
  return { ok: true };
}

/** A backend page that is nothing but tables. */
export function rowsPage(tables: (app: App) => Promise<Rows[]>) {
  return {
    render: async (node: Node) => html.async`<div class=u2-flex>${(await tables(node.app)).map((spec) => renderRows(node, spec))}</div>`,
    api: async (node: Node, vars: Record<string, unknown>) => saveRows(node, await tables(node.app), vars),
    js: ["../cms.backend.shop/pub/rows.js"],
  };
}

import { html, sql } from "@qino/qino";

import { sizeTable } from "../lib/sizeTable.ts";

import type { Db, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Size } from "../lib/sizeTable.ts";

const TITLES: Record<string, string> = { postgres: "PostgreSQL", sqlite: "SQLite" };

const kvTable = (rows: [string, unknown][]) =>
  html`<table class=u2-table><tbody>${rows.map(([k, v]) => html`<tr><td>${k}<td>${v}`)}</table>`;

/** Key values at once; the sizes follow after the page, all variables when opened. */
export function database({ app }: Node): Promise<HtmlString> {
  const { t, db } = app;
  return html.async`
<div class=u2-card>
  <div class=-head>${TITLES[db.dialect] ?? "MySQL"}</div>
  <div style="padding:0">
    ${keyValues(db).then(kvTable)}
    <div cms-part=db-sizes aria-busy=true>…</div>
    <details>
      <summary>${t`All variables`}</summary>
      <div cms-part=db-variables style="max-height:30rem; overflow:auto"></div>
    </details>
  </div>
</div>`;
}

async function keyValues(db: Db): Promise<[string, unknown][]> {
  if (db.dialect === "postgres") {
    const NAMES = ["server_version", "max_connections", "shared_buffers", "work_mem"];
    const rows = await db.query`SELECT name, setting, unit FROM pg_settings WHERE ${sql.in("name", NAMES)} ORDER BY name`;
    return rows.map((r) => [String(r.name), r.setting + (r.unit ? " " + r.unit : "")]);
  }
  if (db.dialect === "sqlite") {
    return [["version", await db.one`SELECT sqlite_version()`], ...await pragmas(db, ["journal_mode", "page_size", "foreign_keys"])];
  }
  const NAMES = ["version", "max_allowed_packet", "innodb_buffer_pool_size", "max_connections"];
  const BYTES = ["max_allowed_packet", "innodb_buffer_pool_size"];
  const map = await db.indexCol<string>`SHOW VARIABLES WHERE ${sql.in("Variable_name", NAMES)}`;
  return NAMES.map((n) => [n, BYTES.includes(n) ? html`<u2-bytes>${map.get(n)}</u2-bytes>` : map.get(n)]);
}

async function pragmas(db: Db, names: string[]) {
  const rows: [string, unknown][] = [];
  for (const name of names) rows.push([name, await db.one`PRAGMA ${sql.raw(name)}`]);
  return rows;
}

export async function dbVariables({ app: { db } }: Node): Promise<HtmlString> {
  if (db.dialect === "postgres") {
    const rows = await db.query`SELECT name, setting FROM pg_settings ORDER BY name`;
    return kvTable(rows.map((r) => [String(r.name), r.setting]));
  }
  if (db.dialect === "sqlite") {
    return kvTable(await pragmas(db, ["journal_mode", "page_size", "cache_size", "foreign_keys", "synchronous", "auto_vacuum"]));
  }
  const rows = await db.query`SHOW VARIABLES`;
  return kvTable(rows.map((r) => [String(r.Variable_name), r.Value]));
}

export async function dbSizes({ app }: Node): Promise<HtmlString> {
  const sizes = await tableSizes(app.db);
  const total = sizes.reduce((sum, [, bytes]) => sum + bytes, 0);
  const totals = await html.async`
    <tr>
      <td>${app.t`Total`}
      <td style="text-align:right"><u2-bytes>${total}</u2-bytes>`;
  return sizeTable(app, app.t`Largest tables`, totals, sizes);
}

async function tableSizes(db: Db): Promise<Size[]> {
  if (db.dialect === "postgres") {
    const rows = await db.query`
      SELECT c.relname AS name, pg_total_relation_size(c.oid) AS bytes
      FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p')`;
    return rows.map((r) => [String(r.name), Number(r.bytes ?? 0)]);
  }
  if (db.dialect === "sqlite") return sqliteTableSizes(db);
  return (await db.query`SHOW TABLE STATUS`)
    .map((r) => [String(r.Name ?? ""), Number(r.Data_length ?? 0) + Number(r.Index_length ?? 0)]);
}

async function sqliteTableSizes(db: Db): Promise<Size[]> {
  const tables = await db.col<string>`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`;
  if (!tables.length) return [];
  const stats = await db.indexCol`
    SELECT COALESCE(m.tbl_name, d.name) AS name, SUM(d.pgsize) AS bytes
    FROM dbstat d
      LEFT JOIN sqlite_master m ON m.name = d.name
    WHERE ${sql.in(sql`COALESCE(m.tbl_name, d.name)`, tables)}
    GROUP BY COALESCE(m.tbl_name, d.name)`.catch(() => new Map());
  return tables.map((name) => [name, Number(stats.get(name) ?? 0)]);
}

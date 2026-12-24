// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";

import { pgDialect, schemaToDbPg } from "../../deps.ts";
import { DbDriver, load } from "./DbDriver.ts";

import type { ExecResult, MigrateOptions, Row } from "./DbDriver.ts";

/** Dates and times as the text Postgres sends, like the other backends: DATE, TIME, TIMESTAMP,
 *  TIMESTAMPTZ. Per pool, not `pg.types` — that one is process-wide, shared by every app. */
const DATE_OIDS = new Set([1082, 1083, 1114, 1184]);
export const pgTypes = (pg: any) => ({
  getTypeParser: (oid: number, format?: string) =>
    DATE_OIDS.has(oid) ? (value: string) => value : pg.types.getTypeParser(oid, format),
});

export class PostgresDriver extends DbDriver {
  dialect = "postgres" as const;
  // An explicit id does not advance the sequence, so each such insert needs a sync.
  override insertSyncsAutoIncrement = false;
  #pg: any;
  #pool: any;
  #ready: Promise<void>;
  // `last` chains a transaction's statements: its client takes one at a time, and pg deprecates
  // queueing them itself (parallel awaits inside a transaction, e.g. Promise.all).
  #tx = new AsyncLocalStorage<{ conn: any; last: Promise<unknown> }>();
  #database: string;
  #adminParams: Record<string, unknown>;

  constructor(conn: string) {
    super();
    const url = new URL(conn);
    this.#database = decodeURIComponent(url.pathname.slice(1));
    url.pathname = "/postgres";
    this.#adminParams = { connectionString: url.href };
    this.#ready = load(import("pg"), ({ default: pg }) => {
      this.#pg = pg;
      this.#pool = new pg.Pool({ connectionString: conn, types: pgTypes(pg) });
    });
  }

  quoteId(id: string) { return pgDialect.quoteId(id); }
  #run(sql: string, params?: unknown[]): Promise<any> {
    const box = this.#tx.getStore();
    if (!box?.conn) return this.#pool.query(sql, params);
    // a box cleared meanwhile sends the late statement to the pool, like the other drivers
    const run = box.last.then(() => (box.conn ?? this.#pool).query(sql, params));
    box.last = run.catch(() => {});
    return run;
  }
  async query(sql: string, params?: unknown[]) {
    if (!this.#pool) await this.#ready;
    return (await this.#run(sql, params)).rows as Row[];
  }
  async exec(sql: string, params?: unknown[], returning?: string) {
    if (!this.#pool) await this.#ready;
    let pgSql = sql;
    if (/^\s*insert\b/i.test(pgSql) && !/\breturning\b/i.test(pgSql)) {
      pgSql = pgSql.replace(/;\s*$/, "") + ` RETURNING ${returning ? this.quoteId(returning) : "*"}`;
    }
    const res = await this.#run(pgSql, params);
    const row = res.rows?.[0] ?? {};
    return { insertId: Number((returning ? row[returning] : Object.values(row)[0]) ?? 0), affectedRows: Number(res.rowCount ?? 0) };
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#tx.getStore()?.conn) return fn();
    if (!this.#pool) await this.#ready;
    const client = await this.#pool.connect();
    const box = { conn: client, last: Promise.resolve() as Promise<unknown> };
    await client.query("BEGIN").catch((e: unknown) => { client.release(); throw e; });
    // COMMIT and ROLLBACK queue behind statements still running
    const end = (sql: string) => box.last.then(() => client.query(sql));
    try { const r = await this.#tx.run(box, fn); await end("COMMIT"); return r; }
    catch (e) { await end("ROLLBACK"); throw e; }
    finally { box.conn = null; client.release(); }
  }
  // Own connection: setval isn't rolled back anyway and must not fail with the caller's transaction.
  override async syncAutoIncrement(table: string, field: string, value: number) {
    if (!this.#pool) await this.#ready;
    await this.#pool.query(
      `SELECT setval(s::regclass, GREATEST($3, COALESCE(pg_sequence_last_value(s::regclass), 0)), true)
       FROM pg_get_serial_sequence($1, $2) s`,
      [table, field, value],
    );
  }
  async listTables() {
    return (await this.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name",
    )).map((r) => r.table_name);
  }
  columns(table: string) {
    return this.query(`
      SELECT c.column_name AS "Field",
        CASE c.data_type
          WHEN 'integer' THEN 'int'
          WHEN 'boolean' THEN 'boolean'
          WHEN 'character varying' THEN COALESCE('varchar(' || c.character_maximum_length || ')', 'varchar')
          WHEN 'character' THEN COALESCE('char(' || c.character_maximum_length || ')', 'char')
          WHEN 'timestamp without time zone' THEN 'datetime'
          WHEN 'timestamp with time zone' THEN 'timestamp'
          WHEN 'bytea' THEN 'blob'
          ELSE c.data_type
        END AS "Type",
        CASE c.is_nullable WHEN 'YES' THEN 'YES' ELSE 'NO' END AS "Null",
        CASE WHEN EXISTS (
          SELECT 1 FROM information_schema.table_constraints tc
          JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
            AND kcu.constraint_schema = tc.constraint_schema AND kcu.table_name = tc.table_name
          WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema
            AND tc.table_name = c.table_name AND kcu.column_name = c.column_name
        ) THEN 'PRI' ELSE '' END AS "Key",
        c.column_default AS "Default",
        CASE WHEN c.is_identity = 'YES' OR c.column_default LIKE 'nextval(%' THEN 'auto_increment' ELSE '' END AS "Extra"
      FROM information_schema.columns c
      WHERE c.table_schema = current_schema() AND c.table_name = $1
      ORDER BY c.ordinal_position
    `, [table]);
  }
  async migrate(schema: any, opts: MigrateOptions = {}) {
    const result = await schemaToDbPg(schema, (sql: string) => this.query(sql), opts);
    await this.#syncAutoIncrements(schema);
    return result;
  }
  async #syncAutoIncrements(schema: any) {
    for (const [table, tableSchema] of Object.entries(schema?.properties ?? {}) as [string, any][]) {
      const fields = tableSchema.additionalProperties?.properties ?? {};
      const auto = Object.keys(fields).find((name) => fields[name]["x-autoincrement"]);
      if (!auto) continue;
      const max = Number((await this.query(`SELECT MAX(${this.quoteId(auto)}) AS max FROM ${this.quoteId(table)}`))[0]?.max ?? 0);
      if (max) await this.syncAutoIncrement(table, auto, max);
    }
  }
  override async ensureDatabase() {
    if (!this.#database) return;
    await this.#ready;
    const pool = new this.#pg.Pool(this.#adminParams);
    try {
      const exists = await pool.query("SELECT 1 FROM pg_database WHERE datname = $1", [this.#database]);
      if (!exists.rowCount) await pool.query(`CREATE DATABASE ${this.quoteId(this.#database)}`);
    } finally {
      await pool.end();
    }
  }
  protected override async closeDriver() {
    await this.#ready.catch(() => {});
    await this.#pool?.end();
  }
}

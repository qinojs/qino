// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";

import { mysqlDialect, schemaToDbMysql } from "../../deps.ts";
import { DbDriver, load } from "./DbDriver.ts";

import type { Pool } from "../../deps.ts";
import type { ExecResult, MigrateOptions, Row } from "./DbDriver.ts";

const SQL_MODE = [
  "STRICT_TRANS_TABLES",
  "ONLY_FULL_GROUP_BY",
  "NO_ZERO_IN_DATE",
  "NO_ZERO_DATE",
  "ERROR_FOR_DIVISION_BY_ZERO",
  "NO_ENGINE_SUBSTITUTION",
].join(",");

export class MysqlDriver extends DbDriver {
  dialect = "mysql" as const;
  #mysql: any;
  #pool!: Pool;
  #ready: Promise<void>;
  // A box, not the connection: clearing it on end sends late writes (debounced saves whose ALS
  // context still points here) to the pool instead of a released connection.
  #tx = new AsyncLocalStorage<{ conn: any }>();
  #database: string;
  #connParams: { host: string; port?: number; user: string; password: string };

  constructor(conn: string) {
    super();
    const url = new URL(conn), port = url.port ? Number(url.port) : undefined;
    this.#database = decodeURIComponent(url.pathname.slice(1));
    if (!this.#database) throw new Error(`MySQL connection string needs a database: ${conn}`);
    this.#connParams = { host: url.hostname || "localhost", ...(port && { port }), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) };
    this.#ready = load(import("mysql2/promise"), ({ default: mysql }) => {
      this.#mysql = mysql;
      this.#pool = mysql.createPool({
        ...this.#connParams, database: this.#database,
        charset: "utf8mb4", multipleStatements: false,
        waitForConnections: true, connectionLimit: 8, timezone: "Z",
        // Dates as strings, like the sqlite driver: no Date per row, same shape on every backend.
        dateStrings: true,
        // Per connection; times connectionLimit still far below max_prepared_stmt_count.
        maxPreparedStatements: 200,
      });
      this.#pool.on("connection", (c: { query(sql: string, p?: unknown[]): void }) => c.query("SET SESSION sql_mode = ?", [SQL_MODE]));
    });
  }

  quoteId(id: string) { return mysqlDialect.quoteId(id); }
  #conn() { return this.#tx.getStore()?.conn ?? this.#pool; }
  async query(sql: string, params?: unknown[]) {
    if (!this.#pool) await this.#ready;
    const [res] = await this.#conn().query(sql, params);
    return res as Row[];
  }
  async exec(sql: string, params?: unknown[], _returning?: string) {
    if (!this.#pool) await this.#ready;
    const [res] = await this.#conn().execute(sql, params as any);
    return res as unknown as ExecResult;
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#tx.getStore()?.conn) return fn();
    if (!this.#pool) await this.#ready;
    const conn = await this.#pool.getConnection();
    const box: { conn: any } = { conn };
    await conn.beginTransaction().catch((e: unknown) => { conn.release(); throw e; });
    try { const r = await this.#tx.run(box, fn); await conn.commit(); return r; }
    catch (e) { await conn.rollback().catch(() => {}); throw e; }
    finally { box.conn = null; conn.release(); }
  }
  async listTables() {
    return (await this.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")).map((r) => Object.values(r)[0]);
  }
  columns(table: string) {
    return this.query(`SHOW FULL COLUMNS FROM ${this.quoteId(table)}`);
  }
  // ALTER TABLE commits an open transaction, but MySQL has no other way to move the counter.
  override async syncAutoIncrement(table: string, _field: string, value: number) {
    await this.exec(`ALTER TABLE ${this.quoteId(table)} AUTO_INCREMENT=${value + 1}`);
  }
  migrate(schema: unknown, opts: MigrateOptions = {}) {
    return schemaToDbMysql(schema, (sql: string) => this.query(sql), opts);
  }
  override async ensureDatabase() {
    await this.#ready;
    const tmp = this.#mysql.createPool({ ...this.#connParams, charset: "utf8mb4" });
    try {
      await tmp.query(`CREATE DATABASE IF NOT EXISTS ${this.quoteId(this.#database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci`);
    } finally {
      await tmp.end();
    }
  }
  protected override async closeDriver() {
    await this.#ready.catch(() => {});
    await this.#pool?.end();
  }
}

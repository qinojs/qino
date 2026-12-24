// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { mysqlDialect, pgDialect, sqliteDialect, schemaToDbMysql, schemaToDbPg, schemaToDbSqlite } from "../../deps.ts";

import type { DatabaseSync } from "node:sqlite";
import type { Pool } from "../../deps.ts";

/** A client library is loaded by the first driver that needs it, so an app on one backend never
 *  loads the others'. Until then `ready` is pending; afterwards a query checks one field. A failed
 *  load is handled here and thrown where it is awaited, so it is not an unhandled rejection. */
function load<T>(lib: Promise<T>, use: (lib: T) => void): Promise<void> {
  const ready = lib.then(use);
  ready.catch(() => {});
  return ready;
}

export type ExecResult = { insertId: number; affectedRows: number };
export type MigrateOptions = { patch?: boolean; force?: boolean };
export type DbDialect = "mysql" | "postgres" | "sqlite";
export type Row = Record<string, any>;

/** Backend abstraction — only the dialect-specific bits live behind this. */
export abstract class DbDriver {
  abstract dialect: DbDialect;
  abstract quoteId(id: string): string;
  /** Receives final dialect SQL (rendered by Db). */
  abstract query(sql: string, params?: unknown[]): Promise<Row[]>;
  abstract exec(sql: string, params?: unknown[], returning?: string): Promise<ExecResult>;
  /** Run fn in a transaction; nested calls join the outer one. */
  abstract transaction<T>(fn: () => Promise<T>): Promise<T>;
  /** Set by drivers with a single connection, where work outside a transaction waits for its
   *  commit — see `Db.unit`. */
  oneConnection = false;
  abstract listTables(): Promise<string[]>;
  /** Column metadata in MySQL `SHOW FULL COLUMNS` shape (Field/Type/Null/Key/Default/Extra). */
  abstract columns(table: string): Promise<Row[]>;
  /** Migrate the database to match the given item JSON-schema (dialect-specific DDL). `warnings`:
   *  what the schema asks for that this dialect cannot do. */
  abstract migrate(schema: unknown, opts?: MigrateOptions): Promise<{ executed: string[]; warnings: string[] }>;
  /** Idempotent — the underlying pools throw when ended twice. */
  close(): Promise<void> { return this.#closed ? Promise.resolve() : (this.#closed = true, this.closeDriver()); }
  protected abstract closeDriver(): Promise<void>;
  #closed = false;
  /** The engine raises the counter itself when a higher explicit id is inserted. */
  insertSyncsAutoIncrement = true;
  /** Move the id counter past `value` (never down). Only for ids the engine did not see. */
  async syncAutoIncrement(_table: string, _field: string, _value: number): Promise<void> {}
  async ensureDatabase(): Promise<void> {}
  /** Load a native extension into the engine (e.g. sqlite-vec); only an embedded engine can. */
  loadExtension(_path: string): void { throw new Error(`${this.dialect}: extensions are installed on the database server`); }

  /** Pick a backend from the connection string scheme. */
  static from(conn: string): DbDriver {
    if (conn.startsWith("sqlite:")) return new SqliteDriver(conn.slice("sqlite:".length) || ":memory:");
    if (/^mysql:\/\//i.test(conn)) return new MysqlDriver(conn);
    if (/^postgres(ql)?:\/\//i.test(conn)) return new PostgresDriver(conn);
    throw new Error(`Unsupported database connection string: ${conn || "(empty)"}`);
  }
}

const SQL_MODE = [
  "STRICT_TRANS_TABLES",
  "ONLY_FULL_GROUP_BY",
  "NO_ZERO_IN_DATE",
  "NO_ZERO_DATE",
  "ERROR_FOR_DIVISION_BY_ZERO",
  "NO_ENGINE_SUBSTITUTION",
].join(",");

class MysqlDriver extends DbDriver {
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
    catch (e) { await conn.rollback(); throw e; }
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

const { Bun, Deno, process } = globalThis as any;

/** `node:sqlite`, in Bun `bun:sqlite` — both answer `exec`, `prepare().all/run`, `loadExtension`
 *  and `close` alike. Loaded on first use, so other backends never load it. */
function openSqlite(path: string): DatabaseSync {
  // sqlite only says "unable to open database file" when the file's directory is missing
  const dir = path === ":memory:" || path.startsWith("file:") ? "" : dirname(path);
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  if (Bun) return new (process.getBuiltinModule("bun:sqlite").Database)(path);
  // Deno: extensions need FFI rights, the flag alone throws without them
  const allowExtension = !Deno || Deno.permissions.querySync({ name: "ffi" }).state === "granted";
  return new (process.getBuiltinModule("node:sqlite").DatabaseSync)(path, { allowExtension });
}

// How long a transaction may hold the connection while work waits, before it counts as deadlock.
const STUCK_MS = 30_000;
// After this long, outside reads stop waiting: the transaction may itself await one (a shared promise).
const READ_WAIT_MS = 2_000;

class SqliteDriver extends DbDriver {
  dialect = "sqlite" as const;
  override oneConnection = true;
  #db: DatabaseSync;
  #path: string;
  #reader?: DatabaseSync; // sees the last commit; opened when first needed
  #begun = 0; // when the open transaction started
  // One shared connection: during a transaction, outside queries must wait.
  // A box, not a flag: clearing it on end sends late writes (debounced saves whose ALS context
  // still points here) through #chain instead of into the finished transaction.
  #txAls = new AsyncLocalStorage<{ open: boolean }>();
  #chain: Promise<unknown> = Promise.resolve();

  constructor(path: string) {
    super();
    this.#path = path;
    this.#db = openSqlite(path);
    this.#db.exec("PRAGMA foreign_keys = ON");
    // One sync per commit instead of per write (a request writes session, log, settings…).
    // NORMAL survives a process crash; only power loss can lose the last commits.
    this.#db.exec("PRAGMA journal_mode = WAL");   // ignored for :memory:, which has no journal
    this.#db.exec("PRAGMA synchronous = NORMAL"); // not persistent — set on every connect
  }

  quoteId(id: string) { return sqliteDialect.quoteId(id); }
  // node:sqlite rejects boolean binds; SQLite has no boolean type, so map to 0/1.
  #bind(params: unknown[]) {
    return params.some((p) => typeof p === "boolean") ? params.map((p) => typeof p === "boolean" ? +p : p) : params;
  }
  #queued = 0;
  #stuck = false;
  // Wait for an open transaction; its own queries (#txAls set) run directly to avoid deadlock.
  // `hold` lets waiters fail before a stuck transaction ends — see below.
  // Nothing queued: run at once (transactions always pass `hold`, so they always queue).
  #serial<T>(fn: () => T | Promise<T>, hold?: Promise<unknown>): Promise<T> {
    if (this.#txAls.getStore()?.open || (!this.#queued && !hold)) return Promise.try(fn);
    this.#queued++;
    const run = this.#chain.then(() => {
      if (this.#stuck) throw new DOMException("SQLite transaction still open", "TimeoutError");
      return fn();
    });
    const finish = () => this.#queued--;
    const done = run.then(finish, finish);
    this.#chain = hold ? Promise.race([done, hold]) : done;
    return run;
  }
  // Compiling SQL is measurable per request; texts repeat since values are bound. SQLite
  // recompiles cached statements itself when the schema changes.
  #prepared = new Map<string, ReturnType<DatabaseSync["prepare"]>>();
  #prepare(sql: string) {
    let stmt = this.#prepared.get(sql);
    if (!stmt) {
      if (this.#prepared.size > 500) this.#prepared.clear(); // limited by code paths, but migrations add more
      this.#prepared.set(sql, stmt = this.#db.prepare(sql));
    }
    return stmt;
  }
  query(sql: string, params: unknown[] = []) {
    const all = (stmt: ReturnType<DatabaseSync["prepare"]>) => stmt.all(...this.#bind(params) as any[]) as Row[];
    const waits = this.#queued && !this.#txAls.getStore()?.open;
    const run = this.#serial(() => all(this.#prepare(sql)));
    if (!waits || this.#path === ":memory:" || !/^\s*select\b/i.test(sql)) return run;
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<Row[]>((resolve) => timer = setTimeout(() => {
      try { resolve(all((this.#reader ??= openSqlite(this.#path)).prepare(sql))); }
      catch { /* e.g. an extension it has not loaded: keep waiting */ }
    }, this.#begun ? Math.max(0, this.#begun + READ_WAIT_MS - Date.now()) : READ_WAIT_MS));
    return Promise.race([run, late]).finally(() => clearTimeout(timer));
  }
  exec(sql: string, params: unknown[] = [], _returning?: string) {
    return this.#serial(() => {
      const r = this.#prepare(sql).run(...this.#bind(params) as any[]);
      return { insertId: Number(r.lastInsertRowid), affectedRows: Number(r.changes) };
    });
  }
  transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#txAls.getStore()?.open) return fn(); // nested → join the running transaction
    const box = { open: true };
    let unblock!: () => void;
    const gate = new Promise<void>((r) => unblock = r);
    // Outside work waits for the commit. A transaction awaiting such work waits for itself and
    // blocks everything (what `db.unit` avoids). Release waiters with an error: running their
    // writes on this connection would silently include them in a possible rollback.
    return this.#serial(() => this.#txAls.run(box, async () => {
      this.#db.exec("BEGIN");
      this.#begun = Date.now();
      const stuck = setTimeout(() => {
        this.#stuck = true;
        if (this.#queued > 1) console.error(`sqlite: transaction open for ${STUCK_MS / 1000}s with ${this.#queued - 1} queries queued behind it — rejecting waiters to break the deadlock; wrap multi-step background work in db.unit()`);
        unblock();
      }, STUCK_MS);
      try { const r = await fn(); this.#db.exec("COMMIT"); return r; }
      catch (e) { this.#db.exec("ROLLBACK"); throw e; }
      finally { box.open = this.#stuck = false; this.#begun = 0; clearTimeout(stuck); }
    }), gate);
  }
  async listTables() {
    const rows = await this.query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
    return rows.map((r) => r.name);
  }
  async columns(table: string) {
    // Map PRAGMA table_info → MySQL SHOW FULL COLUMNS shape so DbField stays dialect-free.
    const rows = await this.query(`PRAGMA table_info(${this.quoteId(table)})`);
    const solo = !rows.some((c) => c.pk > 1);
    return rows.map((c) => ({
      Field: c.name,
      Type: c.type || "text",
      Null: c.notnull ? "NO" : "YES",
      Key: c.pk ? "PRI" : "",
      Default: c.dflt_value,
      // Only a sole `INTEGER PRIMARY KEY` is SQLite's auto-incrementing rowid alias.
      Extra: c.pk && solo && /^integer$/i.test(c.type) ? "auto_increment" : "",
    }));
  }
  // Only AUTOINCREMENT tables have a counter; otherwise there is nothing to move.
  override async syncAutoIncrement(table: string, _field: string, value: number) {
    await this.exec("UPDATE sqlite_sequence SET seq = ? WHERE name = ? AND seq < ?", [value, table, value]).catch(() => {});
  }
  migrate(schema: unknown, opts: MigrateOptions = {}) {
    return schemaToDbSqlite(schema, (sql: string) => this.query(sql), opts);
  }
  override loadExtension(path: string) { this.#db.loadExtension(path); }
  protected override async closeDriver() { this.#reader?.close(); this.#db.close(); }
}

/** Dates and times as the text Postgres sends, like the other backends: DATE, TIME, TIMESTAMP,
 *  TIMESTAMPTZ. Per pool, not `pg.types` — that one is process-wide, shared by every app. */
const DATE_OIDS = new Set([1082, 1083, 1114, 1184]);
export const pgTypes = (pg: any) => ({
  getTypeParser: (oid: number, format?: string) =>
    DATE_OIDS.has(oid) ? (value: string) => value : pg.types.getTypeParser(oid, format),
});

class PostgresDriver extends DbDriver {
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

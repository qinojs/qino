// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { schemaToDbSqlite, sqliteDialect } from "../../deps.ts";
import { DbDriver } from "./DbDriver.ts";

import type { DatabaseSync } from "node:sqlite";
import type { MigrateOptions, Row } from "./DbDriver.ts";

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

export class SqliteDriver extends DbDriver {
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
      catch (e) {
        try { this.#db.exec("ROLLBACK"); } catch { /* a full disk rolls back by itself */ }
        throw e;
      }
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

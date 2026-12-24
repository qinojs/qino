// deno-lint-ignore-file no-explicit-any
import { AsyncLocalStorage } from "node:async_hooks";

import { DbTable } from "./DbTable.ts";
import { snapshotDirty } from "./DbRow.ts";
import { sql, isTemplate, render, resolveSql, mysqlDialect, sqliteDialect, pgDialect } from "../../deps.ts";
import { drivers } from "./drivers.ts";
import { Emitter } from "../Emitter.ts";
import { errMsg } from "../util.ts";
import { dbEvents } from "./DbEvents.ts";

import type { Sql } from "../../deps.ts";
import type { DbDialect, DbDriver, ExecResult, MigrateOptions, Row } from "./DbDriver.ts";
import type { DbRow } from "./DbRow.ts";
import type { DbEvents } from "./DbEvents.ts";

/** A row's first column, without building an array. */
function firstValue(row: Row): unknown {
  for (const name in row) return row[name];
}

type Transaction = { hooks: (() => unknown)[] | null; writes?: [DbTable, unknown][]; retry?: (() => void)[] };
type Pending = { dirty?: Set<DbRow>; scheduled?: boolean; flushing?: Set<Promise<void>> };

export class Db extends Emitter<DbEvents> {
  static override events = dbEvents;

  #tables: Record<string, DbTable> = {};
  #driver: DbDriver;
  #dialect: { quoteId(id: string): string; placeholder(n: number): string; emptyInsert: string };
  #tx = new AsyncLocalStorage<Pending & { tx: Transaction }>();
  schema: Record<string, any> = { properties: {} };

  constructor(conn: string) {
    super();
    this.#driver = drivers.from(conn);
    // Dialect (quoting + placeholders) comes from item.js.
    this.#dialect = { mysql: mysqlDialect, sqlite: sqliteDialect, postgres: pgDialect }[this.#driver.dialect];

    // Every write through a table invalidates the matching row object.
    const invalidate = ({ table, id }: { table: DbTable; id: unknown }, deleted = false) => {
      table.invalidate(id, deleted);
      const tx = this.#tx.getStore()?.tx;
      if (tx?.hooks) (tx.writes ??= []).push([table, id]);
    };
    this.on("table:insert-after", invalidate); // a handle may have cached "missing"
    this.on("table:update-after", invalidate);
    this.on("table:delete-after", (e) => invalidate(e, true));
  }

  // new:
  /* --- pending row writes ------------------------------------------------------------------ */

  #pending: Pending = {};

  // A transaction must never flush another request's rows or wait for its connection.
  #queue() {
    const local = this.#tx.getStore();
    return local?.tx.hooks ? local : this.#pending;
  }

  /** Queue a changed row. Held strongly, so unsaved rows are never collected. */
  markDirty(row: DbRow): void {
    const queue = this.#queue();
    (queue.dirty ??= new Set()).add(row);
    if (queue.scheduled) return;
    queue.scheduled = true;
    queueMicrotask(() => {
      queue.scheduled = false;
      if (queue.dirty) this.#save(queue).catch(() => {}); // errors are reported in #save()
    });
  }

  /** Write all pending rows in one transaction. Failed rows stay dirty with their values. */
  async flush(): Promise<void> {
    const queue = this.#queue();
    if (!queue.flushing?.size) return queue.dirty ? this.#save(queue) : undefined;
    const writes = [...queue.flushing];
    if (queue.dirty) writes.push(this.#save(queue));
    // A rollback must wait for the other writes even when one has failed.
    const results = await Promise.allSettled(writes);
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  async #save(queue: Pending) {
    const rows = queue.dirty!;
    queue.dirty = undefined;
    const save = async () => {
      // Only a standalone flush retries its rows. An explicit transaction owns its rollback.
      const retry: (() => void)[] | undefined = queue === this.#pending ? [] : undefined;
      if (retry) this.#tx.getStore()!.tx.retry = retry;
      for (const row of rows) {
        if (retry && row.$changed) retry.push(row[snapshotDirty]());
        await row.$save();
      }
    };
    const tx = this.#tx.getStore()?.tx;
    const write = tx?.hooks ? this.#within(tx, save) : this.transaction(save);
    (queue.flushing ??= new Set()).add(write);
    try {
      await write;
      queue.flushing.delete(write);
    } catch (e) {
      // Never silent: an unsaved change is data loss; an explicit save() rethrows.
      console.error("db: flushing rows failed:", e);
      // Keep a failed transaction write visible until rollback. Outside, allow a retry.
      if (queue === this.#pending) {
        queue.flushing.delete(write);
        for (const row of rows) if (row.$changed) (queue.dirty ??= new Set()).add(row);
      }
      throw e;
    }
  }

  get dialect(): DbDialect { return this.#driver.dialect; }
  get emptyInsert(): string { return this.#dialect.emptyInsert; }
  get insertSyncsAutoIncrement(): boolean { return this.#driver.insertSyncsAutoIncrement; }
  get tables(): Record<string, DbTable> { return this.#tables; }

  async #run<T>(p: Promise<T>, text: string): Promise<T> {
    try { //console.log(text);
      return await p;
    } catch (e) {
      console.error("db: " + errMsg(e) + "\n" + text.replace(/\s+/g, " "), e);
      throw e;
    }
  }

  /** Render a fragment / tag to this dialect's [sql, params]; awaits promised values. */
  async #sql(a: TemplateStringsArray | Sql, rest: unknown[]): Promise<[string, unknown[]]> {
    const frag = isTemplate(a) ? sql(a, ...rest) : a;
    await resolveSql(frag);
    const { text, params } = render(frag, this.#dialect);
    return [text, params];
  }

  /** Run a fragment via interpolation: `db.query\`${frag}\`` — same for the shortcuts below. */
  async query<T = Row>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> {
    const [text, params] = await this.#sql(strings, values);
    return this.#run(this.#driver.query(text, params), text) as Promise<T[]>;
  }

  async row<T = Row>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T | undefined> {
    return (await this.query<T>(strings, ...values))[0];
  }

  async col<T = unknown>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]> {
    return (await this.query(strings, ...values)).map(firstValue) as T[];
  }

  async one<T = unknown>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T | undefined> {
    const row = (await this.query(strings, ...values))[0];
    return row && firstValue(row) as T;
  }

  /** Map of first column → second column. */
  async indexCol<T = unknown>(strings: TemplateStringsArray, ...values: unknown[]): Promise<Map<string, T>> {
    const rows = await this.query(strings, ...values);
    return new Map(rows.map((r) => { const [k, v] = Object.values(r); return [String(k), v as T]; }));
  }

  exec(strings: TemplateStringsArray, ...values: unknown[]): Promise<ExecResult>;
  exec(frag: Sql, returning?: string): Promise<ExecResult>;
  async exec(a: TemplateStringsArray | Sql, ...rest: unknown[]): Promise<ExecResult> {
    const returning = isTemplate(a) ? undefined : rest[0] as string;
    const [text, params] = await this.#sql(a, rest);
    return this.#run(this.#driver.exec(text, params, returning), text);
  }

  // Update hooks get their own queue so a nested flush never waits for itself.
  #within<T>(tx: Transaction, fn: () => Promise<T>) {
    const local: Pending & { tx: Transaction } = { tx };
    return this.#tx.run(local, async () => {
      try { return await fn(); }
      finally { if (local.dirty || local.flushing?.size) await this.flush(); }
    });
  }

  /** Run fn atomically; nested calls join the outer transaction. */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.#tx.getStore()?.tx.hooks) return this.#driver.transaction(fn); // nested → join
    if (!this.#driver.oneConnection) await this.fire("transaction:before"); // no pool otherwise, see `unit`
    const tx: Transaction = { hooks: [] };
    try {
      const r = await this.#driver.transaction(() => this.#within(tx, fn));
      tx.writes = undefined; // a failing afterCommit hook cannot roll back the data
      tx.retry = undefined;
      for (const hook of tx.hooks!) await hook();
      return r;
    } finally {
      if (tx.retry) for (const restore of tx.retry) restore();
      // A get() between a write and rollback may have cached uncommitted values.
      if (tx.writes) for (const [table, id] of tx.writes) table.invalidate(id);
      tx.writes = undefined;
      tx.hooks = null; // late calls must not queue onto a finished transaction
    }
  }

  /** Run fn without interruption. With a single connection (SQLite) its statements could otherwise
   *  be split by a transaction started meanwhile, and awaiting them inside it deadlocks. Use it for
   *  multi-step background writes; no cost on pools. */
  unit<T>(fn: () => Promise<T>): Promise<T> {
    return this.#driver.oneConnection ? this.transaction(fn) : fn();
  }

  /** Delay a side effect that can't be rolled back (file unlink) until the outer transaction commits. */
  async afterCommit(fn: () => unknown): Promise<void> {
    const hooks = this.#tx.getStore()?.tx.hooks;
    hooks ? hooks.push(fn) : await fn();
  }

  /** Move the id counter past `value`, so that id is never generated again. */
  syncAutoIncrement(table: string, field: string, value: number): Promise<void> {
    if (!Number.isInteger(value) || value < 1) return Promise.resolve();
    return this.#driver.syncAutoIncrement(table, field, value);
  }

  /** Create the database if missing. Run before migration. */
  ensureDatabase(): Promise<void> {
    return this.#driver.ensureDatabase();
  }

  /** Migrate the database to match an item JSON-schema (dialect-specific DDL). Logs what it changes
   *  in an existing database; a new one gets the whole schema, which says nothing. */
  async migrate(schema: unknown, opts?: MigrateOptions): Promise<void> {
    const fresh = !(await this.listTables()).length;
    const { executed, warnings } = await this.#driver.migrate(schema, opts);
    if (!fresh && executed.length) console.log(["db: migrated", ...warnings, ...executed].join("\n"));
  }

  /** The tables in the database now; `tables` has them only from `loadTables()` on. */
  listTables(): Promise<string[]> {
    return this.#driver.listTables();
  }

  /** Column metadata for a table, in MySQL `SHOW FULL COLUMNS` shape. */
  columns(table: string): Promise<Record<string, any>[]> {
    return this.#driver.columns(table);
  }

  /** Load a native extension, e.g. `sqliteVec.load(db)`; sqlite only. */
  loadExtension(path: string): void {
    this.#driver.loadExtension(path);
  }

  /** Load the current tables into memory. Run after migration. */
  async loadTables(): Promise<void> {
    const tables: Record<string, DbTable> = {};
    for (const name of await this.#driver.listTables()) {
      // Keep existing table objects: module installs re-run this, and a new DbTable would lose its
      // row class and identity map.
      tables[name] = this.#tables[name] ?? new DbTable(this, name);
    }
    const results = await Promise.allSettled(Object.values(tables).map(table => table.reloadFields()));
    for (const result of results) if (result.status === "rejected") throw result.reason;
    this.#tables = tables; // swapped at once, so parallel code never sees a half-filled list
  }

  table(name: string): DbTable {
    const table = this.#tables[name];
    if (!table) throw new Error(`unknown table: ${name}`);
    return table;
  }

  async close(): Promise<void> {
    try { if (this.#pending.scheduled || this.#pending.flushing?.size) await this.flush(); }
    finally { await this.#driver.close(); }
  }
  [Symbol.asyncDispose](): Promise<void> { return this.close(); }
}

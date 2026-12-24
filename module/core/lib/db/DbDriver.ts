// deno-lint-ignore-file no-explicit-any

/** A client library is loaded by the first driver that needs it, so an app on one backend never
 *  loads the others'. Until then `ready` is pending; afterwards a query checks one field. A failed
 *  load is handled here and thrown where it is awaited, so it is not an unhandled rejection. */
export function load<T>(lib: Promise<T>, use: (lib: T) => void): Promise<void> {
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
}

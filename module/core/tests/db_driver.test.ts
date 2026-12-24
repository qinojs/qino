import { test } from "node:test";
import { assertEquals, assertThrows } from "./deps.ts";
import { drivers } from "../lib/db/drivers.ts";
import { pgTypes } from "../lib/db/PostgresDriver.ts";
import { Db } from "../lib/db/Db.ts";
import { fs } from "../lib/fs.ts";

import type { DbDriver } from "../lib/db/DbDriver.ts";

test("PostgreSQL driver exposes its dialect and escapes identifiers", async () => {
  const driver = drivers.from("postgresql://qino:secret@localhost/qino");
  assertEquals(driver.dialect, "postgres");
  assertEquals(driver.quoteId('a"b'), '"a""b"');
  await driver.close();
});

test("PostgreSQL dates come as text, like on the other backends; other types parse as usual", async () => {
  const types = pgTypes((await import("pg")).default);
  const parse = (oid: number, text: string) => types.getTypeParser(oid)(text);
  assertEquals(parse(1082, "2026-10-07"), "2026-10-07");
  assertEquals(parse(1114, "2026-10-07 15:25:32"), "2026-10-07 15:25:32");
  assertEquals(parse(1184, "2026-10-07 15:25:32+02"), "2026-10-07 15:25:32+02");
  assertEquals(parse(16, "t"), true); // bool
  assertEquals(parse(1007, "{1,2}"), [1, 2]); // int4[]
});

test("MySQL driver exposes its dialect and escapes identifiers", async () => {
  const driver = drivers.from("mysql://qino:secret@localhost/qino");
  assertEquals(driver.dialect, "mysql");
  assertEquals(driver.quoteId("a`b"), "`a``b`");
  await driver.close();
});

test("DB driver rejects unsupported connection strings", () => {
  assertThrows(() => drivers.from("mysql:host=localhost;dbname=qino"));
});

test("a schema boolean survives a dialect without a boolean type", async () => {
  const schema = {
    properties: {
      t: {
        additionalProperties: {
          properties: {
            id: { type: "integer", "x-index": "primary", "x-autoincrement": true },
            flag: { type: "boolean" },
            count: { type: "integer" },
          },
          required: ["id"],
        },
      },
    },
  };
  const db = new Db("sqlite::memory:");
  await db.migrate(schema, { patch: true });
  db.schema = schema;
  await db.loadTables();
  try {
    await db.table("t").insert({ id: 1, flag: true, count: 7 });
    await db.table("t").insert({ id: 2, flag: false, count: 0 });
    // SQLite writes a boolean into an INTEGER column, so the wrong path here stores the text
    // "false" — which is truthy, turning every later check of the value into a silent yes.
    const rows = await db.query`SELECT id, flag, typeof(flag) AS kind, count FROM t ORDER BY id`;
    assertEquals(rows.map((r) => r.kind), ["integer", "integer"]);
    assertEquals(rows.map((r) => !!r.flag), [true, false]);
    assertEquals(rows.map((r) => r.count), [7, 0]);
  } finally {
    await db.close();
  }
});

test("SQLite keeps concurrent access out of an open transaction", async () => {
  const driver = drivers.from("sqlite:");
  await driver.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");

  // Transaction inserts then rolls back; it awaits inside, so an outside write
  // running meanwhile must NOT join it (the reported isolation bug).
  const rolledBack = driver.transaction(async () => {
    await driver.exec("INSERT INTO t (v) VALUES ('tx')");
    await Promise.resolve();
    throw new Error("boom");
  }).catch((e) => (e as Error).message);

  // Fired while the transaction is in-flight: serialized after it, must survive the rollback.
  const outside = driver.exec("INSERT INTO t (v) VALUES ('outside')");

  assertEquals(await rolledBack, "boom");
  await outside;

  const rows = await driver.query("SELECT v FROM t ORDER BY v");
  assertEquals(rows.map((r) => r.v), ["outside"]);
  await driver.close();
});

test("SQLite: a transaction awaiting an outside read does not block", async () => {
  const dir = await fs.tempDir();
  const driver = drivers.from(`sqlite:${dir}/app.sqlite`);
  try {
    await driver.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
    const read = () => driver.query("SELECT v FROM t");
    let outside!: Promise<unknown[]>;
    const { promise: open, resolve: opened } = Promise.withResolvers<void>();
    const tx = driver.transaction(async () => {
      await driver.exec("INSERT INTO t (v) VALUES ('tx')");
      opened();
      await new Promise((ok) => setTimeout(ok, 5));
      assertEquals(await outside, []); // the last commit, not the open transaction
    });
    await open;
    outside = read();
    await tx;
    assertEquals((await read()).length, 1);

    // A short transaction is still waited for, so nobody caches what it is about to change.
    const short = driver.transaction(async () => {
      await driver.exec("INSERT INTO t (v) VALUES ('short')");
      await new Promise((ok) => setTimeout(ok, 5));
    });
    assertEquals((await read()).length, 2);
    await short;
  } finally {
    await driver.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("afterCommit defers side effects to the outermost commit", async () => {
  const db = new Db("sqlite:");
  const done: string[] = [];

  // No transaction → runs straight away.
  await db.afterCommit(() => void done.push("bare"));
  assertEquals(done, ["bare"]);

  // Nested transaction: the hook must wait for the OUTER commit, not the inner one.
  await db.transaction(async () => {
    await db.transaction(() => db.afterCommit(() => void done.push("committed")));
    assertEquals(done, ["bare"]);
  });
  assertEquals(done, ["bare", "committed"]);

  // Rollback → the hook never runs.
  await db.transaction(async () => {
    await db.afterCommit(() => void done.push("rolled back"));
    throw new Error("boom");
  }).catch(() => {});
  assertEquals(done, ["bare", "committed"]);

  await db.close();
});

test("a write escaping its transaction does not run on the finished one", async () => {
  const driver = drivers.from("sqlite:");
  await driver.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");

  // Node settings save via a debounced setTimeout: the ALS context of the transaction is
  // still active when it fires, but the transaction is long over.
  let late!: Promise<unknown>;
  await driver.transaction(async () => {
    await driver.exec("INSERT INTO t (v) VALUES ('inside')");
    late = new Promise((ok) => setTimeout(() => ok(driver.exec("INSERT INTO t (v) VALUES ('late')")), 5));
  });
  await late;

  // Both rows are there and the late one committed on its own — not swallowed by a closed tx.
  const rows = await driver.query("SELECT v FROM t ORDER BY v");
  assertEquals(rows.map((r) => r.v), ["inside", "late"]);
  await driver.close();
});

test("close() is idempotent, so `await using` can close what a test already closed", async () => {
  const db = new Db("sqlite::memory:");
  await db.query`SELECT 1`;
  await db.close();
  await db.close();                  // the sqlite handle throws ERR_INVALID_STATE without the guard
  await db[Symbol.asyncDispose]();
});

test("A transaction on a pool takes its connection after transaction:before", async () => {
  const from = drivers.from, order: string[] = [];
  const transaction = (fn: () => unknown) => (order.push("connection"), fn());
  drivers.from = () => ({ dialect: "mysql", oneConnection: false, transaction }) as unknown as DbDriver;
  try {
    const db = new Db("mysql://x");
    let ready!: () => void;
    const waited = new Promise<void>((r) => ready = r);
    db.on("transaction:before", () => waited);
    const done = db.transaction(() => db.transaction(() => Promise.resolve()));
    await new Promise((r) => setTimeout(r, 1));
    assertEquals(order, []);
    ready();
    await done;
    assertEquals(order, ["connection", "connection"]); // nested: joins, without waiting again
  } finally { drivers.from = from; }
});

test("SQLite creates the directory of its file", async () => {
  const dir = await fs.tempDir();
  const driver = drivers.from(`sqlite:${dir}/data/new/app.sqlite`);
  try {
    assertEquals(await fs.isFile(`${dir}/data/new/app.sqlite`, { ttl: 0 }), true);
  } finally {
    await driver.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("SQLite: a timeout never lends the open transaction to another caller", async () => {
  const driver = drivers.from("sqlite:");
  await driver.exec("CREATE TABLE t (v TEXT)");
  const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const original = globalThis.setTimeout;
  let timeout!: () => void;
  globalThis.setTimeout = ((fn: () => void) => { timeout = fn; }) as unknown as typeof setTimeout;
  const tx = driver.transaction(async () => {
    started.resolve();
    await resume.promise;
    throw new Error("rollback");
  }).catch((e) => e.message);
  try { await started.promise; } finally { globalThis.setTimeout = original; }
  const outside = driver.exec("INSERT INTO t VALUES ('outside')").then(() => "saved", (e) => e.name);
  timeout();
  const result = await outside;
  resume.resolve();
  assertEquals(await tx, "rollback");
  try {
    assertEquals(result, "TimeoutError");
    await driver.exec("INSERT INTO t VALUES ('later')");
    assertEquals(await driver.query("SELECT v FROM t"), [{ v: "later" }]);
  } finally { await driver.close(); }
});

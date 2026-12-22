// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assert, assertEquals, assertRejects, assertThrows } from "./deps.ts";
import { Db } from "../lib/db/Db.ts";
import { DbRow } from "../lib/db/DbRow.ts";
import { registerRows, Usr } from "../lib/rows.ts";
import { sql } from "../deps.ts";
import coreSchema from "../dbschema.json" with { type: "json" };

class Order extends DbRow {
  declare id: number;
  declare title: string;
  declare time_ordered: number;
  declare note: string;
}

class ShopItem extends DbRow {
  declare title: string;
  declare time_ordered: number;
  place(): void {
    if (this.time_ordered) throw new Error("already ordered");
    this.time_ordered = 1700000000;
  }
}
const itemProps = {
  properties: {
    id: { type: "integer", "x-index": "primary", "x-autoincrement": true },
    title: { type: "string", maxLength: 191 },
    time_ordered: { type: "integer" },
  },
  required: ["id"],
};

const schema = {
  properties: {
    shop_item: { additionalProperties: itemProps },
    shop_order: {
      additionalProperties: {
        properties: {
          id: { type: "integer", "x-index": "primary", "x-autoincrement": true },
          title: { type: "string", maxLength: 191 },
          time_ordered: { type: "integer" },
          note: { type: "string", maxLength: 191 },
        },
        required: ["id"],
      },
    },
  },
};

async function testDb() {
  const db = new Db("sqlite::memory:");
  await db.migrate(schema, { patch: true });
  db.schema = schema;
  await db.loadTables();
  db.table("shop_order").rowClass = Order;
  db.table("shop_item").rowClass = ShopItem;
  return db;
}

test("DbRow: columns are accessors, writes batch into one UPDATE", async () => {
  await using db = await testDb();
  const updates: unknown[] = [];
  db.on("table:update-after", (e: any) => { updates.push(e.data); });
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One", time_ordered: 0, note: "" });

  const order = (await t.get<Order>(1))!;
  assertEquals(order.title, "One");        // accessor, synchronous
  assertEquals(String(order), "1");

  order.title = "Two";                     // synchronous in memory
  order.note = "later";
  assertEquals(order.title, "Two");
  assert(order.$changed);

  await db.flush();
  assertEquals(updates, [{ title: "Two", note: "later" }]); // one write, both columns
  assertEquals(order.$changed, false);

  assertEquals((await db.row`SELECT title, note FROM shop_order WHERE id = 1`), { title: "Two", note: "later" });
});

test("DbRow: an unwritten change is flushed without being asked", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  (await t.get<Order>(1))!.title = "auto";
  await new Promise((r) => setTimeout(r, 0)); // the microtask flush, nobody awaited it
  assertEquals(await db.one`SELECT title FROM shop_order WHERE id = 1`, "auto");
});

test("DbRow: same id gives the same object, so pending changes are shared", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const a = (await t.get<Order>(1))!;
  a.title = "changed";
  const b = (await t.get<Order>(1))!; // must not re-read over the pending change
  assertEquals(a, b);
  assertEquals(b.title, "changed");
});

test("DbRow: $read() writes pending changes before re-reading", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const order = (await t.get<Order>(1))!;
  order.title = "kept";
  await order.$read();
  assertEquals(order.title, "kept");
  assertEquals(await db.one`SELECT title FROM shop_order WHERE id = 1`, "kept");
});

test("DbRow: a write past the object invalidates it, the next get() re-reads", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const order = (await t.get<Order>(1))!;
  assertEquals(order.$stale, false);

  await t.update(1, { title: "from elsewhere" }); // no row object involved
  assert(order.$stale);
  assertEquals((await t.get<Order>(1))!.title, "from elsewhere");
  assertEquals(order.$stale, false);
});

test("DbRow: row TTL is configured per table and disabled by default", async () => {
  await using db = await testDb();
  const orders = db.table("shop_order");
  const items = db.table("shop_item");
  await orders.insert({ id: 1, title: "Order" });
  await items.insert({ id: 1, title: "Item" });
  const order = (await orders.get<Order>(1))!;
  const item = (await items.get<ShopItem>(1))!;

  orders.rowTtl = 1;
  await new Promise((r) => setTimeout(r, 5));
  assert(order.$stale);
  assertEquals(item.$stale, false);
  assertEquals(items.rowTtl, 0);
});

test("DbRow: a delete past the object marks it as gone", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const order = (await t.get<Order>(1))!;

  await t.delete(1);
  assertEquals(order.$exists, false);
  assertEquals(await t.get(1), undefined);
});

test("DbRow: $remove() and $exists", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const order = (await t.get<Order>(1))!;
  await order.$remove();
  assertEquals(order.$exists, false);
  assertEquals(await db.one`SELECT COUNT(*) FROM shop_order`, 0);
});

test("DbRow: add() returns a loaded row, all() maps a query", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  const a = (await t.add<Order>({ title: "a" }))!;
  assert(a.$loaded);
  assertEquals(a.title, "a");
  assertEquals(a.note, null); // untouched column, its db value is only known after the re-read
  await t.add({ title: "b" });

  const rows = await t.all<Order>`WHERE title IN (${"a"}, ${"b"}) ORDER BY id`;
  assertEquals(rows.map((r) => r.title), ["a", "b"]);
  assertEquals(rows[0], a); // identity-mapped
  assertEquals(await t.all().then((r) => r.length), 2);
});

test("DbRow: a subclass carries behaviour, registered per table", async () => {
  await using db = await testDb();
  const t = db.table("shop_item");
  await t.insert({ id: 1, title: "One", time_ordered: 0 });
  const order = (await t.get<ShopItem>(1))!;
  assert(order instanceof ShopItem);
  order.place();
  assertThrows(() => order.place(), Error, "already ordered");
  await order.$save();
  assertEquals(await db.one`SELECT time_ordered FROM shop_item WHERE id = 1`, 1700000000);
});

test("DbRow: a member colliding with a column is refused, loudly", async () => {
  class Colliding extends DbRow {
    title(): string { return "shadowed"; }
  }
  const db = new Db("sqlite::memory:");
  const collideSchema = { properties: { collide_test: { additionalProperties: { properties: { id: { type: "integer", "x-index": "primary" }, title: { type: "string", maxLength: 20 } }, required: ["id"] } } } };
  await db.migrate(collideSchema, { patch: true });
  db.schema = collideSchema;
  await db.loadTables();
  db.table("collide_test").rowClass = Colliding;
  try {
    assertThrows(() => db.table("collide_test").row(1), Error, 'collides with a member');
  } finally {
    await db.close();
  }
});

test("DbRow: unknown columns are refused, JSON is the values", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One", time_ordered: 0, note: "" });
  const order = (await t.get<Order>(1))!;
  assertThrows(() => order.$set("nope", 1), Error, "unknown column");
  assertEquals(JSON.parse(JSON.stringify(order)), { id: 1, title: "One", time_ordered: 0, note: "" });
  assertEquals(order.$keys, ["id", "title", "time_ordered", "note"]);
});

test("DbRow: $set(values) is the awaitable form", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const order = (await t.get<Order>(1))!;
  await order.$set({ title: "x", note: "y" });
  assertEquals(await db.row`SELECT title, note FROM shop_order WHERE id = 1`, { title: "x", note: "y" });
});

test("DbRow: a failed write keeps the values and the row dirty", async () => {
  const db = await testDb();
  try {
    const t = db.table("shop_order");
    await t.insert({ id: 1, title: "One" });
    const order = (await t.get<Order>(1))!;
    db.on("table:update-before", () => { throw new Error("denied"); });
    order.title = "attempt";
    await assertRejects(() => order.$save(), Error, "denied");
    assert(order.$changed);
    assertEquals(order.title, "attempt"); // nothing silently dropped
  } finally {
    await db.flush().catch(() => {}); // the queued retry, before the connection goes
    await db.close();
  }
});

test("Db: retrying a rolled-back flush saves every changed column of every row", async () => {
  await using db = await testDb();
  const table = db.table("shop_order");
  const first = (await table.add<Order>({ id: 1, title: "one" }))!;
  const second = (await table.add<Order>({ id: 2, title: "two" }))!;
  let writes = 0;
  db.on("table:update-before", () => {
    if (++writes === 2) throw new Error("denied");
  });
  first.title = "new";
  first.note = "keep";
  second.title = "other";
  await assertRejects(() => db.flush(), Error, "denied");
  assertEquals(await db.col`SELECT title FROM shop_order ORDER BY id`, ["one", "two"]);
  assert(first.$changed && second.$changed);
  await db.flush();
  assertEquals(await db.col`SELECT title FROM shop_order ORDER BY id`, ["new", "other"]);
  assertEquals(await db.one`SELECT note FROM shop_order WHERE id = 1`, "keep");
  assert(!first.$changed && !second.$changed);
});

test("Db: a failing afterCommit hook never queues a committed row for retry", async () => {
  await using db = await testDb();
  const row = (await db.table("shop_order").add<Order>({ id: 1, title: "old" }))!;
  db.on("table:update-after", () => db.afterCommit(() => { throw new Error("hook failed"); }));
  row.title = "saved";
  await assertRejects(() => db.flush(), Error, "hook failed");
  assert(!row.$changed);
  await db.flush();
  assertEquals(await db.one`SELECT title FROM shop_order`, "saved");
});

test("DbRow: a second module must extend the class, it cannot replace it", async () => {
  await using db = await testDb();
  class Other extends DbRow {}
  assertThrows(() => { db.table("shop_order").rowClass = Other; }, Error, "must extend it");

  class Extended extends Order { extra() { return "ok"; } }
  db.table("shop_order").rowClass = Extended;
  await db.table("shop_order").insert({ id: 1, title: "One" });
  assertEquals((await db.table("shop_order").get<Extended>(1))!.extra(), "ok");
});

test("Db: tables stay reachable while loadTables runs", async () => {
  await using db = await testDb();
  // A session timer or a parallel request must not meet a half-introspected database, so the
  // check runs inside the introspection itself — waiting for a real overlap never interleaves.
  const columns = db.columns.bind(db);
  let missed = "";
  let calls = 0;
  (db as unknown as { columns: typeof columns }).columns = (table: string) => {
    calls++;
    try { db.table("shop_order"); } catch (e) { missed ||= (e as Error).message; }
    return columns(table);
  };
  await db.loadTables();
  assert(calls > 0);
  assertEquals(missed, "");
});

test("Db: loadTables reads in parallel and preserves table order and identity", async () => {
  await using db = await testDb();
  for (let i = 0; i < 20; i++) await db.exec`CREATE TABLE ${sql.id(`extra_${i}`)} (id INTEGER PRIMARY KEY)`;
  await db.loadTables();
  const tables = Object.values(db.tables);
  const columns = db.columns.bind(db);
  let active = 0, peak = 0;
  db.columns = async name => {
    peak = Math.max(peak, ++active);
    try { return await columns(name); }
    finally { active--; }
  };
  await db.loadTables();
  assertEquals(peak, tables.length);
  assertEquals(active, 0);
  Object.values(db.tables).forEach((table, i) => assert(table === tables[i]));
  assertEquals(db.table("shop_order").rowClass, Order);
});

test("Db: failed loadTables waits for pending reads and keeps the table map", async () => {
  await using db = await testDb();
  const tables = db.tables;
  const columns = db.columns.bind(db);
  let active = 0;
  db.columns = async name => {
    active++;
    try {
      await Promise.resolve();
      if (name === "shop_item") throw new Error("metadata unavailable");
      return await columns(name);
    } finally { active--; }
  };
  await assertRejects(() => db.loadTables(), Error, "metadata unavailable");
  assertEquals(active, 0);
  assert(db.tables === tables);
});

test("DbRow: a numeric column reads back as a number, whatever the driver hands over", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const row = (await t.get<Order>(1))!;
  row.$receive({ id: "1", title: "One", time_ordered: "1700000000.0000", note: "7" });
  assertEquals(row.id, 1);
  assertEquals(row.time_ordered, 1700000000);
  assertEquals(row.note, "7"); // a string column stays a string
});

test("DbTable.rowBy: a lookup by a non-key column lands in the identity map", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });

  const found = await t.rowBy<Order>("title", "One");
  assertEquals(String(found), "1");
  assert(found === t.row<Order>(1)); // the object the map already holds, not a second one

  // written past the table layer, so nothing invalidates — the repeat lookup must not have asked
  await db.exec`UPDATE shop_order SET title = ${"Changed"} WHERE id = ${1}`;
  assertEquals((await t.rowBy<Order>("title", "One"))?.title, "One");

  await t.update(1, { title: "Renamed" }); // a write through the table does reach the handle
  assertEquals(await t.rowBy<Order>("title", "One"), undefined);
  assertEquals(String(await t.rowBy<Order>("title", "Renamed")), "1");
});

test("DbTable.rowBy: a row's own save of the column leaves no hit under the old value", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  await t.insert({ id: 1, title: "One" });
  const row = (await t.rowBy<Order>("title", "One"))!;
  row.$set("title", "Two");
  await row.$save(); // its own update-after keeps it fresh, so only the value tells the key is old
  assertEquals(await t.rowBy<Order>("title", "One"), undefined);
  assert(await t.rowBy<Order>("title", "Two") === row);
});

test("DbTable.rowBy: a value with no row is not remembered", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  assertEquals(await t.rowBy("title", "Later"), undefined);
  await t.insert({ id: 1, title: "Later" }); // whoever missed inserts it — the next lookup has to see it
  assertEquals(String(await t.rowBy("title", "Later")), "1");
});

test("usr.contacts is the natural way in and out of usr_contact", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate({ properties: { usr: coreSchema.properties.usr, usr_contact: coreSchema.properties.usr_contact } });
  await db.loadTables();
  db.table("usr").rowClass = Usr;
  const usr = (await db.table("usr").add<Usr>({ username: "one@qino.test" }))!;

  await usr.contacts.add("email", "private@qino.test");
  await usr.contacts.add("email", "  Work@Qino.Test  "); // whitespace and case never make a second contact
  await usr.contacts.add("phone", "0041 79 123 45 67"); // and a kind that knows more says more
  assertEquals((await usr.contacts.list("email")).map((c) => [c.address, Boolean(c.main)]), [
    ["private@qino.test", true], // the first one of a kind becomes the main
    ["work@qino.test", false],
  ]);
  assertEquals(await usr.contact("phone"), "+41791234567");

  await usr.contacts.setMain("email", "WORK@qino.test");
  assertEquals(await usr.contact("email"), "work@qino.test");

  await usr.contacts.remove("email", "work@qino.test");
  assertEquals(await usr.contact("email"), "private@qino.test"); // the flag moves on
  await db.close();
});

test("usr.grps() follows changes of usr_grp", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate({ properties: (({ usr, usr_grp, client, client_usr }) => ({ usr, usr_grp, client, client_usr }))(coreSchema.properties) });
  await db.loadTables();
  registerRows(db);
  const usr = (await db.table("usr").add<Usr>({ username: "one@qino.test" }))!;
  assertEquals(await usr.grps(), [0]);
  await db.table("usr_grp").ensure({ usr_id: usr.id, grp_id: 7 });
  assertEquals(await usr.grps(), [0, 7]);
  await db.table("usr_grp").delete({ usr_id: usr.id, grp_id: 7 });
  assertEquals(await usr.grps(), [0]);
  await db.close();
});

test("DbRow: the same class binds different columns in equally wide tenant tables", async () => {
  class Shared extends DbRow { declare label: string; }
  await using a = new Db("sqlite:");
  await using b = new Db("sqlite:");
  await a.query`CREATE TABLE sample (id INTEGER PRIMARY KEY, title TEXT)`;
  await b.query`CREATE TABLE sample (id INTEGER PRIMARY KEY, label TEXT)`;
  for (const db of [a, b]) {
    await db.loadTables();
    db.table("sample").rowClass = Shared;
  }
  const first = await a.table("sample").add({ id: 1, title: "A" });
  const second = await b.table("sample").add<Shared>({ id: 1, label: "B" });
  assertEquals(second!.label, "B");
  second!.label = "saved";
  await b.flush();
  assertEquals(await b.one`SELECT label FROM sample`, "saved");
  assertEquals(first!.$get("title"), "A");
});

test("DbRow: rollback invalidates inserted and reloaded rows, including unique lookups", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  const row = await t.add<Order>({ id: 1, title: "original" });
  let inserted: DbRow | undefined;
  await assertRejects(() => db.transaction(async () => {
    inserted = await t.add({ id: 2, title: "temporary" });
    await t.update(1, { title: "changed" });
    assert(await t.rowBy("title", "changed") === row);
    throw new Error("rollback");
  }), Error, "rollback");
  assert(inserted);
  assertEquals(await t.get(2), undefined);
  assertEquals(await t.rowBy("title", "changed"), undefined);
  assert(await t.get(1) === row);
  assertEquals(row!.title, "original");
});

test("Db: an explicit flush waits for an automatic write already in progress", async () => {
  await using db = await testDb();
  const row = await db.table("shop_order").add<Order>({ id: 1, title: "old" });
  const started = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const events: string[] = [];
  db.on("table:update-before", () => { started.resolve(); return resume.promise; });
  db.on("table:update-after", () => { events.push("write"); });
  row!.title = "new";
  await started.promise;
  const flushed = db.flush().then(() => events.push("flush"));
  resume.resolve();
  await flushed;
  assertEquals(await db.one`SELECT title FROM shop_order`, "new");
  assertEquals(events, ["write", "flush"]);
});

test("Db: closing immediately after an assignment waits for the scheduled write", async () => {
  const db = await testDb();
  const row = await db.table("shop_order").add<Order>({ id: 1, title: "old" });
  let saved = false;
  db.on("table:update-after", () => db.afterCommit(() => saved = true));
  row!.title = "new";
  await db.close();
  assert(saved);
});

test("Db: a flush inside an update hook never waits for its own transaction", async () => {
  await using db = await testDb();
  const row = await db.table("shop_order").add<Order>({ id: 1, title: "old" });
  db.on("table:update-after", () => db.flush());
  row!.title = "new";
  await db.flush();
  assertEquals(await db.one`SELECT title FROM shop_order`, "new");
});

test("Db: a transaction waits for its automatic writes before commit or rollback", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  const row = (await t.add<Order>({ id: 1, title: "original" }))!;
  db.on("table:update-before", () => new Promise<void>((resolve) => setTimeout(resolve, 5)));
  await db.transaction(async () => { row.title = "committed"; });
  assertEquals(await db.one`SELECT title FROM shop_order`, "committed");
  await assertRejects(() => db.transaction(async () => {
    row.title = "temporary";
    await Promise.resolve(); // the automatic flush has started
    await db.flush();
    assertEquals(await db.one`SELECT title FROM shop_order`, "temporary");
    throw new Error("rollback");
  }), Error, "rollback");
  assertEquals((await t.get<Order>(1))!.title, "committed");
});

test("Db: an automatic write failure still aborts the transaction after the callback resumes", async () => {
  await using db = await testDb();
  const t = db.table("shop_order");
  const row = (await t.add<Order>({ id: 1, title: "old" }))!;
  db.on("table:update-before", () => { throw new Error("denied"); });
  await assertRejects(() => db.transaction(async () => {
    await t.insert({ id: 2, title: "other" });
    row.title = "attempt";
    await new Promise((resolve) => setTimeout(resolve, 0));
  }), Error, "denied");
  assertEquals(await t.get(2), undefined);
});

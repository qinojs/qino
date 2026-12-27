import { test } from "node:test";
import { Db } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";
import { tableStatus } from "@qino/qino/cms.backend.superuser.db";

import { cleanOrphans, dropExtraField, dropExtraTable, findOrphans, maintain, maintenanceActions, schemaExtras } from "../lib/cleanup.ts";
import { createMissingIndex, dropRedundantIndex, fulltextMissing, indexIssues } from "../lib/indexes.ts";
import { sequenceIssue, syncSequence } from "../lib/sequences.ts";
import { isEmptyField, longestValue, validateTable } from "../lib/validate.ts";
import { cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const { name, dependencies } = manifest;

async function testDb() {
  const db = new Db("sqlite:");
  await db.exec`CREATE TABLE parent (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`;
  await db.exec`CREATE TABLE child (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER, stale TEXT)`;
  await db.exec`CREATE TABLE optional (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER)`;
  await db.exec`CREATE TABLE strict (id INTEGER PRIMARY KEY AUTOINCREMENT, parent_id INTEGER NOT NULL)`;
  await db.exec`CREATE TABLE extra (id INTEGER PRIMARY KEY AUTOINCREMENT)`;
  db.schema = { properties: {
    parent: { additionalProperties: {
      properties: { id: { type: "integer", "x-index": "primary" }, name: { type: "string", enum: ["kept"], maxLength: 4 } },
      required: ["id", "name"],
    } },
    child: { additionalProperties: { properties: {
      id: { type: "integer" },
      parent_id: { type: "integer", "x-qg-parent": "parent", "x-qg-on-parent-delete": "cascade" },
    } } },
    optional: { additionalProperties: { properties: {
      id: { type: "integer" },
      parent_id: { type: "integer", "x-qg-parent": "parent", "x-qg-on-parent-delete": "setnull" },
    } } },
    strict: { additionalProperties: {
      properties: {
        id: { type: "integer" },
        parent_id: { type: "integer", "x-qg-parent": "parent", "x-qg-on-parent-delete": "setnull" },
      },
      required: ["id", "parent_id"],
    } },
  } };
  await db.loadTables();
  return db;
}

test("cms.backend.superuser.db.cleanup: metadata is wired", () => {
  assertEquals(name, "cms.backend.superuser.db.cleanup");
  assertEquals(dependencies, ["cms.backend.superuser.db"]);
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.superuser.db.cleanup: finds and deletes orphan relations", async () => {
  await using db = await testDb();
  const parent = await db.table("parent").insert({ name: "kept" });
  await db.table("child").insert({ parent_id: parent });
  await db.table("child").insert({ parent_id: 999 });
  await db.table("child").insert({ parent_id: null });
  const optional = await db.table("optional").insert({ parent_id: 999 });

  const issues = await findOrphans(db);
  assertEquals(issues.map(({ table, field, onDelete, count }) => ({ table, field, onDelete, count })), [
    { table: "child", field: "parent_id", onDelete: "cascade", count: 1 },
    { table: "optional", field: "parent_id", onDelete: "setnull", count: 1 },
  ]);
  assertEquals(await cleanOrphans(db, "child", "parent_id"), { cleaned: 1, remaining: 0, action: "cascade" });
  assertEquals(await cleanOrphans(db, "optional", "parent_id"), { cleaned: 1, remaining: 0, action: "setnull" });
  assertEquals(await db.one`SELECT COUNT(*) FROM child`, 2);
  assertEquals((await db.table("optional").selectByID(optional!))?.parent_id, null);
});

test("cms.backend.superuser.db.cleanup: only removes structures outside the schema", async () => {
  await using db = await testDb();
  assertEquals(schemaExtras(db).map(({ table, field }) => [table, field]), [["child", "stale"], ["extra", undefined]]);

  await dropExtraField(db, "child", "stale");
  await dropExtraTable(db, "extra");
  assertEquals(schemaExtras(db), []);
});

test("cms.backend.superuser.db.cleanup: reports columns wider than the schema", async () => {
  const db = new Db("sqlite:");
  await db.exec`CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, wide VARCHAR(255), fits VARCHAR(50), note TEXT)`;
  db.schema = { properties: { t: { additionalProperties: { properties: {
    id:   { type: "integer", "x-index": "primary" },
    wide: { type: "string", maxLength: 100 },
    fits: { type: "string", maxLength: 50 },
    note: { type: "string", maxLength: 20 },   // TEXT carries no declared length — not comparable
  } } } } };
  await db.loadTables();
  await db.table("t").insert({ wide: "abc", fits: "x", note: "y" });

  assertEquals(schemaExtras(db), [{ table: "t", field: "wide", status: "field-oversized", current: 255, required: 100 }]);
  assertEquals(await longestValue(db, "t", "wide"), 3);   // narrowing would not truncate
  await db.close();
});

test("cms.backend.superuser.db.cleanup: names the fulltext indexes SQLite does not create", async () => {
  const db = new Db("sqlite:");
  await db.exec`CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT, title TEXT)`;
  db.schema = { properties: { t: { additionalProperties: { properties: {
    id:    { type: "integer", "x-index": "primary" },
    body:  { type: "string", "x-index": "fulltext" },
    title: { type: "string", "x-index": true },
  } } } } };
  await db.loadTables();
  assertEquals(fulltextMissing(db, "t"), ["body"]);
  assertEquals((await indexIssues(db, "t")).some((issue) => issue.field === "body"), false); // a hint, not an issue
  await db.close();
});

test("cms.backend.superuser.db.cleanup: a primary key needs no index of its own, a vector gets none in SQLite", async () => {
  const db = new Db("sqlite:");
  await db.exec`CREATE TABLE parent (id INTEGER PRIMARY KEY)`;
  await db.exec`CREATE TABLE meta (parent_id INTEGER PRIMARY KEY, embedding VECTOR)`;
  db.schema = { properties: {
    parent: { additionalProperties: { properties: { id: { type: "integer", "x-index": "primary" } } } },
    meta: { additionalProperties: { properties: {
      parent_id: { type: "integer", "x-index": "primary", "x-qg-parent": "parent" },
      embedding: { type: "array", items: { type: "number" }, "x-vector": true, "x-index": true },
    } } },
  } };
  await db.loadTables();
  assertEquals(await indexIssues(db, "meta"), []);
  await db.close();
});

test("cms.backend.superuser.db.cleanup: exposes supported SQLite maintenance", async () => {
  await using db = await testDb();
  const status = await tableStatus(db, "child");
  assertEquals(maintenanceActions(db, status), ["check", "analyze", "reindex"]);
  assertEquals(await maintain(db, "check", "child", status), "ok");
});

test("cms.backend.superuser.db.cleanup: renders one table-centric overview", async () => {
  await using db = await testDb();
  await db.table("child").insert({ parent_id: 999 });
  await db.table("strict").insert({ parent_id: 999 });
  const out = String(await cms.node.render({ app: { db } } as never));
  assertEquals(out.match(/<table/g)?.length, out.match(/<\/table>/g)?.length);
  assertEquals((out.match(/<table/g)?.length ?? 0) > 1, true);
  assertEquals(out.includes("data-action=clean-orphans"), true);
  assertEquals(out.includes("Outside schema in extra"), true);
  assertEquals(out.includes("data-inspect=\"orphans\""), true);
  assertEquals(out.includes("Parent empty"), true);
  assertEquals(out.includes('disabled title="field is NOT NULL"'), true);
  assertEquals(out.includes("missing"), true);
  assertEquals(out.includes("parent_id"), true);
  assertEquals(out.includes("<u2-menubutton>"), true);
  assertEquals(out.includes("<details>"), false);
  assertEquals(out.includes("data-table-search"), true);
  assertEquals(out.includes("u2-table -Sticky"), true);
  assertEquals(out.includes("data-sort-handler"), true);
  assertEquals(out.includes(">Overhead"), true);
});

test("cms.backend.superuser.db.cleanup: manages only verified index issues", async () => {
  await using db = await testDb();
  assertEquals((await indexIssues(db, "child")).some((issue) => issue.kind === "missing" && issue.field === "parent_id"), true);
  await createMissingIndex(db, "child", "parent_id");
  assertEquals((await indexIssues(db, "child")).some((issue) => issue.kind === "missing" && issue.field === "parent_id"), false);

  await db.exec`CREATE INDEX duplicate_parent ON child(parent_id)`;
  const duplicate = (await indexIssues(db, "child")).find((issue) => issue.kind === "duplicate");
  assertEquals(duplicate?.actionable, true);
  await dropRedundantIndex(db, "child", duplicate!.index!);
  assertEquals((await indexIssues(db, "child")).some((issue) => issue.kind === "duplicate" || issue.kind === "redundant"), false);
});

test("cms.backend.superuser.db.cleanup: validates portable schema rules and empty extra fields", async () => {
  await using db = await testDb();
  assertEquals(await isEmptyField(db, "child", "stale"), true);
  await db.exec`INSERT INTO child (parent_id, stale) VALUES (${null}, ${"legacy"})`;
  await db.exec`INSERT INTO parent (name) VALUES (${"wrong-long"}), (${null})`;
  assertEquals(await isEmptyField(db, "child", "stale"), false);
  assertEquals(await validateTable(db, "parent"), [
    { field: "name", rule: "required", count: 1 },
    { field: "name", rule: "enum", count: 1 },
    { field: "name", rule: "maxLength 4", count: 1 },
  ]);
});

test("cms.backend.superuser.db.cleanup: repairs a verified auto-id sequence", async () => {
  await using db = await testDb();
  await db.table("parent").insert({ name: "kept" });
  await db.exec`UPDATE sqlite_sequence SET seq = ${0} WHERE name = ${"parent"}`;
  assertEquals(await sequenceIssue(db, "parent"), { field: "id", current: 0, max: 1 });
  await syncSequence(db, "parent");
  assertEquals(await sequenceIssue(db, "parent"), null);
});

test("cms.backend.superuser.db.cleanup: API returns targeted row updates", async () => {
  await using db = await testDb();
  const node = { app: { db } } as never;

  const maintenance = await cms.node.api(node, { action: "maintenance", maintenance: "check", table: "child" }) as {
    message: string;
    rows: Record<string, string>;
  };
  assertEquals(maintenance.message, "ok");
  assertEquals(maintenance.rows.child.includes('data-table-name="child"'), true);

  const drop = await cms.node.api(node, { action: "drop-table", table: "extra" });
  assertEquals(drop, { message: "Table extra deleted", remove: "extra" });
  assertEquals(db.tables.extra, undefined);
});

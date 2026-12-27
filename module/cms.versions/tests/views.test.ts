// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { App, Ctx, fs, requestStorage, sql } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { tableEntriesCopyTo } from "../lib/Spaces.ts";
import { ensureView, historicalViews, versedTables } from "../lib/Vers.ts";
import { healthChecks } from "../healthChecks.ts";

async function versionedApp() {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms").add("cms.versions");
  await app.init();
  return app;
}

// Historical views are one-shot: one set per browsed log entry would pile up in the database,
// where nothing collects them again — not a restart, not the GC.
const views = (app: App) =>
  app.db.col<string>`SELECT name FROM sqlite_master WHERE type = 'view' AND name LIKE '_vers_5%'`;

test("historicalViews: routes reads while open, drops every view on dispose", async () => {
  await using app = await versionedApp();
  const ctx = { app, state: {} as any } as any;

  {
    await using _v = await historicalViews(ctx, 0, 5);
    assertEquals((await views(app)).length, 7);
    assertEquals(!!ctx.state.dbScope.tables, true);
  }

  assertEquals(await views(app), []);
  assertEquals(ctx.state.dbScope.tables, undefined); // routing stopped, request cache stays
});

test("historicalViews: requests at the same log keep their own views", async () => {
  await using app = await versionedApp();
  const a = { app, state: {} as any } as any, b = { app, state: {} as any } as any;
  const first = await historicalViews(a, 0, 5);
  {
    await using _b = await historicalViews(b, 0, 5);
    await first[Symbol.asyncDispose](); // the first request ends while the second reads
    assertEquals((await views(app)).length, 7);
    await app.db.one`SELECT count(*) FROM ${sql.id(b.state.dbScope.tables.page)}`; // throws if it was dropped
  }
  assertEquals(await views(app), []);
});

test("tableEntriesCopyTo: copying from an old log leaves no view behind", async () => {
  await using app = await versionedApp();
  const ctx = await Ctx.create(app, new Request("http://qino.test/"), { appUrl: "/" });
  await requestStorage.run(ctx, () => tableEntriesCopyTo(app.db, "page", { id: 1 }, 0, 5, 1));
  assertEquals(await views(app), []);
});

test("historicalViews: a failed render leaves no view behind", async () => {
  await using app = await versionedApp();
  const ctx = { app, state: {} as any } as any;

  const failed = await (async () => {
    await using _v = await historicalViews(ctx, 0, 5);
    throw new Error("render failed");
  })().then(() => "", (e) => e.message);

  assertEquals(failed, "render failed");
  assertEquals(await views(app), []);
});

test("historicalViews: a half-built set is dropped when setup itself fails", async () => {
  const queries: unknown[] = [];
  let columns = 0;
  const db = {
    on() {},
    query(...args: unknown[]) { queries.push(args); },
    columns() {
      if (++columns > 1) throw new Error("setup failed");
      return [{ Field: "id", Key: "PRI" }];
    },
  };
  Object.assign(versedTables(db as never), { page: true, page_text: true });
  const ctx = { app: { db }, state: {} as any } as any;

  await assertRejects(() => historicalViews(ctx, 0, 2), Error, "setup failed");

  assertEquals(queries.length, 3); // create first view (2 queries), then drop it
});

test("ensureView: space and log must be integers, they end up as raw SQL", async () => {
  await using app = await versionedApp();
  for (const [space, log] of [["1) OR (1=1", 0], [0, 1.5], [NaN, 0]] as any[])
    await assertRejects(() => ensureView(app.db, "page", space, log), TypeError);
});

test("health check: old historical views go, open and head views stay", async () => {
  await using app = await versionedApp();
  await app.db.query`CREATE VIEW ${sql.id("_vers_5_space_0_page")} AS SELECT 1 AS x`; // from before views were dropped
  await ensureView(app.db, "page", 1, 0); // a head view, reused
  const ctx = { app, state: {} as any } as any;
  {
    await using _v = await historicalViews(ctx, 0, 7); // in use
    const check = healthChecks(app).cleanup!["version views"];
    const found = await check();
    assertEquals(await found!.solutions!.drop.solve(), "1 views dropped");
    assertEquals(await check(), undefined);
    assertEquals(Number(await app.db.one`SELECT count(*) FROM sqlite_master WHERE type = 'view' AND name LIKE '_vers_7%'`), 7);
  }
  assertEquals(Number(await app.db.one`SELECT count(*) FROM sqlite_master WHERE type = 'view' AND name LIKE '_vers_0_space_1_page'`), 1);
});

import { test } from "node:test";
import { Db } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { migrateNav } from "./migrateNav.ts";

import type { App } from "@qino/qino";

test("migrate_from_php: a navigation of all pages keeps showing the hidden ones", async () => {
  const db = new Db("sqlite::memory:");
  await db.query`CREATE TABLE page (id INTEGER PRIMARY KEY, module TEXT, settings TEXT)`;
  const all = JSON.stringify({ filter_visible: "all", level: 1 });
  await db.exec`INSERT INTO page (id, module, settings) VALUES (1, ${"cms.cont.nav2"}, ${all}),
    (2, ${"cms.cont.nav3"}, ${JSON.stringify({ filter_visible: "hidden" })}), (3, ${"cms.cont.nav3"}, NULL), (4, ${"cms.cont.text"}, ${all})`;

  await migrateNav({ db } as App);
  const settings = (await db.query`SELECT settings FROM page ORDER BY id`).map((r) => r.settings && JSON.parse(String(r.settings)));
  assertEquals(settings, [{ filter_visible: "", level: 1 }, { filter_visible: "hidden" }, null, { filter_visible: "all", level: 1 }]);

  await db.close();
});

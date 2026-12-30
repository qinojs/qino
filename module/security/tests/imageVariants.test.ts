import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { reports, suspicion } from "../mod.ts";
import { get, settle, withApp } from "./app.ts";

test("security: many images are fine, ever new sizes of one are reported", () => withApp(async (app) => {
  for (let i = 1; i <= 60; i++) await get(app, "1.1.1.1", `dbFile/${i}/u-abc/w-300/a.jpg`);
  for (let i = 0; i < 60; i++) await get(app, "1.1.1.1", `dbFile/1/u-abc/w-300/${i}.jpg`); // the name makes no variant
  await settle();
  assertEquals(reports(app), []);

  for (let i = 1; i <= 45; i++) await get(app, "6.6.6.6", `dbFile/7/u-abc/w-${i}/a.jpg`);
  await settle();
  assertEquals(reports(app).map((r) => r.reason), Array(5).fill("image variants: file 7"));
  assertEquals(Math.round(suspicion(app, "6.6.6.6")), 10);
  assertEquals(suspicion(app, "1.1.1.1"), 0);
}));

test("security: sizes others already asked for do not count", () => withApp(async (app) => {
  for (let i = 1; i <= 60; i++) await get(app, `2.2.2.${i % 3}`, `dbFile/7/u-abc/w-${i}/a.jpg`);
  for (let i = 1; i <= 60; i++) await get(app, "3.3.3.3", `dbFile/7/u-abc/w-${i}/a.jpg`);
  await settle();
  assertEquals(reports(app), []);
}));

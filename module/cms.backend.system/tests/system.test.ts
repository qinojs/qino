import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Db, fs } from "@qino/qino";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { healthChecks } from "../healthChecks.ts";
import { sizeTable } from "../lib/sizeTable.ts";
import { dbSizes } from "../parts/database.ts";
import { diskUsage } from "../parts/storage.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Size } from "../lib/sizeTable.ts";

const t = (strings: TemplateStringsArray, ...values: unknown[]) => Promise.resolve(String.raw(strings, ...values));

test("cms.backend.system: disk usage counts every file once, folders by their second level", async () => {
  const dir = await mkdtemp(join(tmpdir(), "qino-system-")) + "/";
  try {
    await fs.mkdir(dir + "cache/core/deep");
    await fs.mkdir(dir + "data/cms");
    await fs.write(dir + "root.txt", "1");
    await fs.write(dir + "cache/core/a", "22");
    await fs.write(dir + "cache/core/deep/b", "333");
    await fs.write(dir + "data/cms/c", "4444");
    const { total, folders } = await diskUsage(dir);
    assertEquals(total, 10);
    assertEquals(folders.sort(), [["cache/core", 5], ["data/cms", 4]]);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("cms.backend.system: size table shows the biggest first and folds the rest", async () => {
  const sizes = Array.from({ length: 7 }, (_, i): Size => [`t${i}`, i]);
  const out = String(await sizeTable({ t } as unknown as App, "Tables", "" as never, sizes));
  const [top, rest] = out.split("<details>");
  assertStringIncludes(rest, "2 more");
  assertEquals([...top.matchAll(/t\d/g)].map(String), ["t6", "t5", "t4", "t3", "t2"]);
  assertEquals([...rest.matchAll(/t\d/g)].map(String), ["t1", "t0"]);
});

test("cms.backend.system: table sizes and clock check on sqlite", async () => {
  const db = new Db("sqlite::memory:");
  try {
    await db.exec`CREATE TABLE product (id INTEGER)`;
    const app = { db, t, dir: "/nowhere/" } as unknown as App;
    assertStringIncludes(String(await dbSizes({ app } as unknown as Node)), "product");

    const check = healthChecks(app).warning["database clock differs"];
    assertEquals(await check(), undefined);
    const behind = { ...app, db: { dialect: "sqlite", one: () => Promise.resolve(Date.now() / 1000 - 3600) } } as unknown as App;
    assertStringIncludes((await healthChecks(behind).warning["database clock differs"]())!.info!, "3600 seconds");
  } finally {
    await db.close();
  }
});

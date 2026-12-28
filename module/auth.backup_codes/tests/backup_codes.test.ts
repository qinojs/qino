import { test } from "node:test";
import { ApiError, Db } from "@qino/qino";
import { assertEquals, assertMatch, assertRejects, authAttemptDbSchema, authDbSchema } from "@qino/qino/tests";

import { generate, left, spend } from "../mod.ts";
import { authFactors } from "../plugin.ts";

import type { App, Ctx } from "@qino/qino";

async function setup() {
  const db = new Db("sqlite::memory:");
  await db.migrate({ properties: { ...authDbSchema.properties, ...authAttemptDbSchema.properties } });
  await db.loadTables();
  const suspicious: unknown[] = [];
  const app = {
    db,
    modules: { linked: () => [{ name: "auth.backup_codes", plugin: { authFactors } }] },
    fire: (name: string, e: unknown) => {
      if (name === "suspicious") suspicious.push(e);
      return Promise.resolve(e);
    },
    [Symbol.asyncDispose]: () => db.close(),
  };
  const sess = { data: { core: { via: new Proxy({}, { get: () => () => {} }) } } };
  const ctx = { app, userId: 7, sess } as unknown as Ctx;
  return { app: app as unknown as App & AsyncDisposable, ctx, suspicious };
}

test("backup_codes: generate creates 10 unique grouped codes and replaces old ones", async () => {
  const { app, ctx } = await setup();
  await using _ = app;
  const first = await generate(ctx);
  assertEquals(first.length, 10);
  assertEquals(new Set(first).size, 10);
  for (const code of first) assertMatch(code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assertEquals(await left(app, 7), 10);

  const second = await generate(ctx);
  assertEquals(await left(app, 7), 10);
  await assertRejects(() => spend(ctx, first[0]), ApiError, "does not match");
  assertEquals(await spend(ctx, second[0]), true);
  assertEquals(await left(app, 7), 9);
});

test("backup_codes: spend normalizes input, consumes once, and flags bad attempts", async () => {
  const { app, ctx, suspicious } = await setup();
  await using _ = app;
  const codes = await generate(ctx);
  const messy = `  ${codes[0].toLowerCase().replaceAll("-", " ")}  `;

  assertEquals(await spend(ctx, messy), true);
  assertEquals(await left(app, 7), 9);

  // Reusing a spent code or passing an unknown one fails and fires suspicious
  await assertRejects(() => spend(ctx, codes[0]), ApiError, "does not match");
  await assertRejects(() => spend(ctx, "0000-0000-0000"), ApiError, "does not match");
  assertEquals(suspicious.length, 2);
});

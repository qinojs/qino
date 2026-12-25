// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals, testContext } from "./deps.ts";
import { tokenDigest } from "../lib/crypto.ts";
import { App } from "../lib/App.ts";
import { fs } from "../lib/fs.ts";

function sessionFake(sessionUserId: number) {
  const writes: unknown[][] = [];
  const data = { core: { userId: (...a: unknown[]) => { if (a.length) writes.push(a); return sessionUserId; } } };
  return { sess: { data } as any, writes };
}

test("Ctx: userId falls back to the cookie session", async () => {
  const ctx = await testContext({ sess: sessionFake(5).sess });

  assertEquals(ctx.userId, 5);
  assertEquals(ctx.statelessAuth, false);
});

/** Authenticate against an app that records which hash names the client and the session. */
async function authenticated(userId: number, actor: string) {
  const { sess, writes } = sessionFake(5);
  const seen: { client?: string; sess?: string; pinned?: boolean } = {};
  const app = {
    db: { table: () => ({ rowBy: () => undefined, add: async ({ hash }: any) => (seen.client = hash, { $id: "3" }) }) },
    sessions: { load: (token: string, pinned: boolean) => (Object.assign(seen, { sess: token, pinned }), { token }) },
  };
  const ctx = await testContext({ sess, app });
  await ctx.authenticate(userId, actor);
  return { ctx, seen, writes };
}

test("Ctx: authenticate beats the cookie session and never writes it", async () => {
  const { ctx, writes } = await authenticated(7, "api_key:1");
  assertEquals(ctx.userId, 7);
  assertEquals(ctx.statelessAuth, true);
  assertEquals(writes.length, 0);
});

test("Ctx: a credential's actor is one client and one pinned session, named by a secret hash", async () => {
  const { ctx, seen } = await authenticated(7, "api_key:1");
  assertEquals(ctx.clientId, "3");
  assertEquals(seen.client?.length, 22);
  assertEquals(seen.client, tokenDigest(seen.sess!)); // stored as digest, like a cookie's
  assertEquals(seen.pinned, true);
  assertEquals((await authenticated(7, "api_key:1")).seen.client, seen.client);
  assertEquals((await authenticated(7, "api_key:2")).seen.client === seen.client, false);
  assertEquals((await authenticated(8, "api_key:1")).seen.client === seen.client, false);
});

test("ctx.user stays loaded after garbage collection", async () => {
  const gc = (globalThis as any).Bun?.gc ?? (globalThis as any).gc; // node needs --expose-gc
  if (!gc) return;
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  const id = Number(await app.db.table("usr").insert({ username: "gc", superuser: true, pw: "", given_name: "G", family_name: "C" }));
  const ctx = await testContext({ app, userId: id, set: { app } });
  for (let i = 0; i < 3; i++) { gc(true); await new Promise((r) => setTimeout(r, 10)); }
  assertEquals(ctx.user!.$exists, true); // the row identity map holds rows weakly; ctx must not
  assertEquals(!!ctx.user!.superuser, true);
  await fs.remove(app.dir, { recursive: true });
});

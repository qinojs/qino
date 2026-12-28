import { test } from "node:test";
import { AccessError, App, fs, invoke, runAs, unixTime } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { api } from "../api.ts";
import { generateToken, hashToken, keyPrefix } from "../lib/keys.ts";

async function withApp(fn: (app: App) => Promise<void>) {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("auth.api_keys");
  await app.init();
  await app.settings.core.url("https://qino.test/");
  try {
    await fn(app);
  } finally {
    await new Promise((r) => setTimeout(r, 50));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

test("auth.api_keys: invalid, expired, and inactive-user keys are rejected with 401", async () => {
  await withApp(async (app) => {
    const active = Number(await app.db.table("usr").insert({ username: "active@example.test", active: true }));
    const inactive = Number(await app.db.table("usr").insert({ username: "inactive@example.test", active: false }));
    const addKey = async (usrId: number, expires: number | null = null) => {
      const token = generateToken();
      await app.db.table("api_key").insert({ usr_id: usrId, name: "k", prefix: keyPrefix(token), hash: hashToken(token), created: unixTime(), expires });
      return token;
    };
    const valid = await addKey(active, unixTime() + 3600);
    const expired = await addKey(active, unixTime() - 10);
    const disabled = await addKey(inactive);

    const call = (token: string) => app.fetch(new Request("https://qino.test/api/auth.api_keys", { headers: { authorization: "Bearer " + token } }));
    const ok = await call(valid);
    assertEquals(ok.status, 200);
    await ok.body?.cancel();

    for (const bad of ["qk_does_not_exist_at_all", expired, disabled]) {
      const res = await call(bad);
      assertEquals(res.status, 401);
      assertEquals(res.headers.get("www-authenticate"), "Bearer");
      await res.body?.cancel();
    }
  });
});

test("auth.api_keys: only owner or superuser can revoke a key, and revocation takes effect immediately", async () => {
  await withApp(async (app) => {
    const alice = Number(await app.db.table("usr").insert({ username: "alice@example.test", active: true }));
    const bob = Number(await app.db.table("usr").insert({ username: "bob@example.test", active: true }));
    const su = Number(await app.db.table("usr").insert({ username: "su@example.test", active: true, superuser: true }));
    const addKey = async (usrId: number) => {
      const token = generateToken();
      const id = Number(await app.db.table("api_key").insert({ usr_id: usrId, name: "k", prefix: keyPrefix(token), hash: hashToken(token), created: unixTime() }));
      return { id, token };
    };
    const k1 = await addKey(alice), k2 = await addKey(alice);

    await assertRejects(() => runAs(app, bob, "test", () => invoke(api, "DELETE", `/${k1.id}`)), AccessError);
    assertEquals(await runAs(app, alice, "test", () => invoke(api, "DELETE", `/${k1.id}`)), { ok: true });
    assertEquals(await runAs(app, su, "test", () => invoke(api, "DELETE", `/${k2.id}`)), { ok: true });

    const res = await app.fetch(new Request("https://qino.test/api/auth.api_keys", { headers: { authorization: "Bearer " + k1.token } }));
    assertEquals(res.status, 401);
    await res.body?.cancel();
  });
});

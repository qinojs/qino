import { test } from "node:test";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { searchUsers } from "../api-exports.ts";

test("cms: searchUsers finds only whom one may see", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  app.stores.add(import.meta.resolve("../../store.json")).add("user.image");
  await app.init();
  try {
    const { db } = app;
    const usr = async (given_name: string, more = {}) => Number(await db.table("usr").insert({ given_name, family_name: "Test", username: given_name.toLowerCase(), active: true, superuser: false, pw: "", ...more }));
    const [me, mate, reader, stranger] = [await usr("Me"), await usr("Mate", { organization: "ACME" }), await usr("Reader"), await usr("Stranger")];
    const boss = await usr("Boss", { superuser: true });
    const team = Number(await db.table("grp").insert({ name: "team", members_visible: true }));
    const news = Number(await db.table("grp").insert({ name: "news" })); // off by default
    for (const id of [me, mate]) await db.table("usr_grp").insert({ usr_id: id, grp_id: team });
    for (const id of [me, reader]) await db.table("usr_grp").insert({ usr_id: id, grp_id: news });
    await db.table("usr_contact").insert({ type: "email", address: "hello@acme.test", usr_id: mate, main: true, created: 1 });

    const file = await app.dbFiles.add("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
    await db.table("usr").update(mate, { image_id: file.id });

    const find = async (id: number, q: string, opt = {}) => {
      const ctx = await Ctx.create(app, new Request("http://qino.test/"), { appUrl: "/" });
      ctx.sess = await app.sessions.load();
      return requestStorage.run(ctx, async () => {
        if (id) { await ctx.authenticate(id, "test"); await db.table("usr").get(ctx.user); }
        return searchUsers(q, opt);
      });
    };
    const as = async (...args: Parameters<typeof find>) => (await find(...args)).map((u) => u.value).sort((a, b) => a - b);
    assertEquals(await as(me, "test"), [me, mate]); // the team, not the newsletter
    assertEquals(await as(stranger, "test"), [stranger]); // in no group
    assertEquals(await as(0, "test"), []); // nobody
    assertEquals(await as(me, "hello@acme"), [mate]); // by an address
    assertEquals(await as(me, String(mate)), [mate]); // by id, which names a chosen one
    assertEquals(await as(me, String(reader)), []);
    assertEquals((await find(me, "test")).filter((u) => u.image?.includes("dbFile/")).map((u) => u.value), [mate]); // the only one with an image
    assertEquals(await as(me, "test", { all: true }), [me, mate, reader, stranger]); // no superuser
    assertEquals(await as(boss, "test"), [me, mate, reader, stranger, boss]);
    await db.table("usr_grp").insert({ usr_id: boss, grp_id: team });
    assertEquals(await as(me, "test"), [me, mate, boss]); // in the team a superuser is a member as any other
  } finally {
    await new Promise((r) => setTimeout(r, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

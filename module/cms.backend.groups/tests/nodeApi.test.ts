import { test } from "node:test";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";

import nodeApi from "../nodeApi.ts";

test("cms.backend.groups: who may add whom", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.backend.groups");
  await app.init();
  try {
    const { db } = app, node = await cms(app).node(1);
    const usr = async (username: string, superuser = false) => Number(await db.table("usr").insert({ username, active: true, superuser, pw: "" }));
    const [me, mate, stranger, boss] = [await usr("me@x.test"), await usr("mate@x.test"), await usr("stranger@x.test"), await usr("boss@x.test", true)];
    const [team, other] = [Number(await db.table("grp").insert({ name: "team" })), Number(await db.table("grp").insert({ name: "other" }))];
    for (const id of [me, mate]) await db.table("usr_grp").insert({ usr_id: id, grp_id: team });
    const as = async (id: number, vars: Record<string, unknown>) => {
      const ctx = await Ctx.create(app, new Request("http://qino.test/"), { appUrl: "/" });
      ctx.sess = await app.sessions.load();
      return requestStorage.run(ctx, async () => { await ctx.authenticate(id, "test"); await db.table("usr").get(ctx.user); return nodeApi(node, vars); });
    };
    const members = async (grp: number) => (await db.col`SELECT usr_id FROM usr_grp WHERE grp_id = ${grp} ORDER BY usr_id`).map(Number);
    const denied = { error: "You are not a member of this group and cannot manage its members." };

    // not a member: nothing
    assertEquals(await as(me, { set_usr: other, usr_id: me, add: 1 }), denied);
    assertEquals(await as(stranger, { set_usr: team, usr_id: mate, add: 0 }), denied);
    assertEquals(await as(stranger, { add_email: team, email: "stranger@x.test" }), denied);

    // a member: who is not seen only by the whole address, which says nothing about an account
    assertEquals(await as(me, { users: "stranger" }), []);
    assertEquals(await as(me, { users: "stranger@x.test" }), [{ value: "stranger@x.test", label: "stranger@x.test" }]);
    assertEquals(await as(me, { users: "nobody@x.test" }), [{ value: "nobody@x.test", label: "nobody@x.test" }]);
    assertEquals(await as(me, { set_usr: team, usr_id: stranger, add: 1 }), false);
    assertEquals(await as(me, { add_email: team, email: "nobody@x.test" }), { error: "No user found with this email address." });
    assertEquals(await as(me, { add_email: team, email: "Stranger@x.test" }), 1);
    assertEquals(await members(team), [me, mate, stranger]);
    assertEquals(await as(me, { set_usr: team, usr_id: stranger, add: 0 }), 1);
    assertEquals(await members(team), [me, mate]);

    // only a superuser makes members visible; then they are found
    assertEquals(await as(me, { save: team, name: "members_visible", value: true }), false);
    assertEquals(await as(me, { users: "mate" }), []);
    assertEquals(await as(boss, { save: team, name: "members_visible", value: true }), 1);
    assertEquals((await as(me, { users: "mate" })).map((u: { value: number }) => u.value), [mate]);

    assertEquals(await as(boss, { set_usr: other, usr_id: stranger, add: 1 }), 1);
    assertEquals(await members(other), [stranger]);
  } finally {
    await new Promise((r) => setTimeout(r, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

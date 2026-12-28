import { test } from "node:test";
import { App, Ctx, fs, requestStorage, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";

async function withCms(fn: (app: App) => Promise<void>) {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  await app.settings.core.url("https://example.test/");
  try {
    await fn(app);
  } finally {
    await new Promise((r) => setTimeout(r, 50));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

const asGuest = async <T>(app: App, fn: () => Promise<T>) => {
  const ctx = await Ctx.create(app, new Request("https://example.test/"), { appUrl: "/" });
  ctx.sess = await app.sessions.load();
  return requestStorage.run(ctx, fn);
};

test("cms node access: inheritance, explicit deny, user/group grants, and superuser", async () => {
  await withCms(async (app) => {
    const su = Number(await app.db.table("usr").insert({ username: "su", active: true, superuser: true }));
    const alice = Number(await app.db.table("usr").insert({ username: "alice", active: true }));
    const bob = Number(await app.db.table("usr").insert({ username: "bob", active: true }));
    const grp = Number(await app.db.table("grp").insert({ name: "editors" }));
    await app.db.table("usr_grp").insert({ usr_id: bob, grp_id: grp });

    const { pub, inherited, locked } = await runAs(app, su, "test", async () => {
      const root = await cms(app).node(1);
      const pub = await root.createChild({ access: 1 });
      const inherited = await pub.createChild({ access: null });
      const locked = await pub.createChild({ access: 0 });
      return { pub, inherited, locked };
    });

    const level = (who: number | null, id: number) =>
      who === null
        ? asGuest(app, async () => (await cms(app).node(id)).access())
        : runAs(app, who, "test", async () => (await cms(app).node(id)).access());

    // Public parent, inherited child, explicitly locked child
    assertEquals([await level(null, pub.id), await level(null, inherited.id), await level(null, locked.id)], [1, 1, 0]);
    assertEquals([await level(alice, locked.id), await level(su, locked.id)], [0, 3]);

    // Direct user grant overrides locked node and can be revoked
    await runAs(app, su, "test", async () => { await (await cms(app).node(locked.id)).changeUser(alice, 2); });
    assertEquals([await level(alice, locked.id), await level(bob, locked.id)], [2, 0]);
    await runAs(app, su, "test", async () => { await (await cms(app).node(locked.id)).changeUser(alice, 0); });
    assertEquals(await level(alice, locked.id), 0);

    // Group grant on locked node grants access to member, not non-member, and can be revoked
    await runAs(app, su, "test", async () => { await (await cms(app).node(locked.id)).changeGroup(grp, 2); });
    assertEquals([await level(bob, locked.id), await level(alice, locked.id)], [2, 0]);
    await runAs(app, su, "test", async () => { await (await cms(app).node(locked.id)).changeGroup(grp, 0); });
    assertEquals(await level(bob, locked.id), 0);
  });
});

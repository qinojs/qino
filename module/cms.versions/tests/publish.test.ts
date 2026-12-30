import { test } from "node:test";
import { App, fs, invoke, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals, assertRejects } from "@qino/qino/tests";

test("cms.versions: an old version comes back, a version the page is not in changes nothing", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.versions").add("cms.cont.text");
  await app.init();
  await app.settings.core.url("https://example.test/");
  try {
    const su = Number(await app.db.table("usr").insert({ username: "su", pw: "", active: true, superuser: true }));
    const as = <T>(fn: () => Promise<T>) => runAs(app, su, "test", fn);
    const first = Number(await app.db.table("log").insert({}));
    const id = await as(async () => {
      const page = await (await cms(app).node(1)).createChild({ name: "old" });
      await page.cont("main", "cms.cont.text");
      return page.id;
    });
    const then = Number(await app.db.one`SELECT max(_vers_log) FROM _vers_page WHERE id = ${id}`);
    await as(async () => { await (await cms(app).node(id)).set("name", "new"); });

    const state = async () => [
      await app.db.one`SELECT name FROM page WHERE id = ${id}`,
      Number(await app.db.one`SELECT COUNT(*) FROM page WHERE basis = ${id}`),
      Number(await app.db.one`SELECT COUNT(*) FROM sqlite_master WHERE type = 'view'`),
    ];
    const publish = (options: Record<string, unknown>) =>
      as(() => invoke(app.apiTree, "POST", "cms.versions/publish-node", { input: { pid: id, options } }));

    assertEquals(await state(), ["new", 1, 0]);
    for (const options of [{ fromSpace: 77 }, { toSpace: 78 }, { fromLog: first }, { fromLog: -5 }, { fromLog: 1.5 }]) {
      await assertRejects(() => publish(options), Error, undefined, JSON.stringify(options));
      assertEquals([options, await state()], [options, ["new", 1, 0]]);
    }
    await publish({ fromLog: then + 1 });
    assertEquals(await state(), ["old", 1, 0]);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

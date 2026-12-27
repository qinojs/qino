import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals, testContext } from "@qino/qino/tests";

import { filesSetOrder } from "../api-exports.ts";

test("cms: new children append, also past sort gaps and from xml", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  try {
    const root = await cms(app).node(1);
    const far = await root.createChild({ sort: 900 });
    const next = await root.createChild();
    const ids = async () => [...(await root.children()).keys()];
    assertEquals((await ids()).slice(-2), [far.id, next.id]);

    const page = await root.createChild();
    await page.fromXml(`<page><cont module="cms.cont.text" name="a"/><cont module="cms.cont.text" name="b"/></page>`);
    assertEquals((await page.conts()).map((c) => c.vs.name), ["a", "b"]);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("cms: child finds the page of that name, creates it with defaults otherwise; layouts live in system/layout", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  try {
    const root = await cms(app).node(1);
    await root.cont("system"); // a cont of that name is no page
    const system = await root.child("system", { visible: false });
    assertEquals([system.vs.type, system.vs.name, !!system.vs.visible], ["p", "system", false]);
    assertEquals((await root.child("system")).id, system.id);

    const layoutPage = await cms(app).layoutPage("cms.layout.system");
    const layouts = await system.child("layout");
    assertEquals(Number(layoutPage.vs.basis), layouts.id);
    assertEquals((await cms(app).layoutPage("cms.layout.system")).id, layoutPage.id);
    assertEquals((await cms(app).nodeByPath(["system", "layout"]))?.id, layouts.id);
    assertEquals(await cms(app).nodeByPath(["system", "nowhere"]), undefined); // finds, never makes
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("cms: files sort by their reversed name, whole characters kept", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  try {
    const page = await (await cms(app).node(1)).createChild();
    for (const name of ["b.jpg", "a.jpg", "😀.jpg", "z.gif"]) {
      await page.addFile(await app.dbFiles.add(`data:text/plain,${encodeURIComponent(name)}`), name);
      await app.db.exec`UPDATE file SET name = ${name} WHERE id = (SELECT file_id FROM page_file WHERE page_id = ${page.id} AND name = ${name})`;
    }
    const ctx = await testContext({ app: { db: app.db, modules: app.modules } });
    await requestStorage.run(ctx, () => filesSetOrder(page, "name_reverse"));
    assertEquals([...(await page.files()).keys()], ["z.gif", "😀.jpg", "a.jpg", "b.jpg"]);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { add, remove, set, tasks } from "../mod.ts";

async function withApp(fn: (app: App) => Promise<void>) {
  const dir = await fs.tempDir();
  const app = new App({ db: "sqlite::memory:", dir: dir + "/" });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    await fn(app);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

test("open tasks come due first; done ones drop out and come back", () => withApp(async (app) => {
  const a = (await add(app, 7, { title: "a" }))!;
  await add(app, 7, { title: "b", due: "2026-12-24" });
  await add(app, 7, { title: "c", due: "2026-12-10" });
  await add(app, 8, { title: "other's" });
  assertEquals((await tasks(app, 7)).map((t) => t.title), ["c", "b", "a"]);
  assertEquals(await set(app, 7, a, { done: true }), true);
  assertEquals((await tasks(app, 7)).map((t) => t.title), ["c", "b"]);
  assertEquals((await tasks(app, 7, { done: true })).map((t) => t.title), ["a"]);
  await set(app, 7, a, { done: false, title: "a2" });
  assertEquals((await tasks(app, 7)).at(-1)?.title, "a2");
}));

test("only one's own tasks; deleting a task deletes the tasks below it", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!;
  const sub = (await add(app, 7, { title: "step", parent_id: top }))!;
  assertEquals(await add(app, 8, { title: "intruder", parent_id: top }), undefined);
  assertEquals(await set(app, 8, sub, { done: true }), false);
  assertEquals(await remove(app, 8, top), false);
  assertEquals(await remove(app, 7, top), true);
  assertEquals((await tasks(app, 7)).length, 0);
}));

test("a task moves under another of one's own, never below itself", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!;
  const step = (await add(app, 7, { title: "step", parent_id: top }))!;
  const loose = (await add(app, 7, { title: "loose" }))!;
  const other = (await add(app, 8, { title: "other's" }))!;
  assertEquals(await set(app, 7, loose, { parent_id: top }), true);
  const moved = (await tasks(app, 7)).find((t) => t.id === loose)!;
  assertEquals([moved.parent_id, moved.sort], [top, 2]);
  assertEquals(await set(app, 7, top, { parent_id: step }), false);
  assertEquals(await set(app, 7, top, { parent_id: top }), false);
  assertEquals(await set(app, 7, loose, { parent_id: other }), false);
  assertEquals(await set(app, 7, loose, { parent_id: 0 }), true);
}));

test("done marks the open tasks below it done; opening it again opens only it", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!;
  const sub = (await add(app, 7, { title: "sub", parent_id: top }))!;
  await add(app, 7, { title: "subsub", parent_id: sub });
  await add(app, 7, { title: "beside" });
  await set(app, 7, top, { done: true });
  assertEquals((await tasks(app, 7)).map((t) => t.title), ["beside"]);
  await set(app, 7, top, { done: false });
  assertEquals((await tasks(app, 7)).map((t) => t.title), ["top", "beside"]);
}));

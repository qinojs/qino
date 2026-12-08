import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { access, add, EDIT, grant, grants, remove, set, tasks } from "../mod.ts";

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
  assertEquals(moved.parent_id, top);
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

test("a group edits a shared task and the tasks below it", () => withApp(async (app) => {
  await app.db.table("usr_grp").insert({ usr_id: 8, grp_id: 3 });
  const top = (await add(app, 7, { title: "top" }))!;
  const sub = (await add(app, 7, { title: "sub", parent_id: top }))!;
  await add(app, 7, { title: "private" });
  assertEquals(await set(app, 8, sub, { done: true }), false);
  assertEquals(await grant(app, 8, top, 3, EDIT), false);
  assertEquals(await grant(app, 7, top, 3, 1), false);
  assertEquals(await grant(app, 7, top, 3, EDIT), false); // 7 isn't in group 3 yet
  await app.db.table("usr_grp").insert({ usr_id: 7, grp_id: 3 });
  assertEquals(await grant(app, 7, top, 3, EDIT), true);
  assertEquals((await tasks(app, 8)).map((t) => t.title), ["top", "sub"]);
  assertEquals(await access(app, 8, sub), EDIT);
  assertEquals(await grants(app, 8, top), [{ grp_id: 3, access: EDIT }]);
  const mine = (await add(app, 8, { title: "mine", parent_id: sub }))!;
  assertEquals(await set(app, 8, sub, { usr_id: 9 }), false); // 9 may not edit it
  assertEquals(await set(app, 8, sub, { usr_id: 8 }), true);
  await grant(app, 7, top, 3, 0);
  assertEquals((await tasks(app, 8)).map((t) => t.title), ["sub", "mine"]);
  assertEquals(await access(app, 8, top), 0);
  assertEquals(await access(app, 8, mine), EDIT);
}));

test("a deleted user's private tasks go, shared ones stay with no one responsible", () => withApp(async (app) => {
  const usr = Number(await app.db.table("usr").insert({ username: "gone" }));
  const shared = (await add(app, usr, { title: "shared" }))!;
  const below = (await add(app, usr, { title: "below", parent_id: shared }))!;
  await add(app, usr, { title: "private" });
  const above = (await add(app, usr, { title: "above" }))!;
  const handed = (await add(app, usr, { title: "handed", parent_id: above }))!;
  await app.db.table("usr_grp").insert({ usr_id: usr, grp_id: 3 });
  await grant(app, usr, shared, 3, EDIT);
  for (const usr_id of [usr, 7]) await app.db.table("usr_grp").insert({ usr_id, grp_id: 4 });
  await grant(app, usr, handed, 4, EDIT);
  assertEquals(await set(app, usr, handed, { usr_id: 7 }), true);
  await app.db.table("usr").delete(usr);
  const left = await app.db.query<{ id: number; usr_id: number }>`SELECT id, usr_id FROM task ORDER BY id`;
  assertEquals(left.map((t) => [Number(t.id), Number(t.usr_id)]), [[shared, 0], [below, 0], [above, 0], [handed, 7]]);
}));

test("a repeating task comes back at its next time when done; the tasks below it stay", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "renew", due: "2020-03-01" }))!;
  const sub = (await add(app, 7, { title: "pay", parent_id: id }))!;
  assertEquals(await set(app, 7, id, { repeat: "FREQ=SOMETIMES" }), false);
  assertEquals(await set(app, 7, id, { repeat: "FREQ=YEARLY" }), true);
  await set(app, 7, sub, { done: true });
  assertEquals(await set(app, 7, id, { done: true }), true);
  const [task] = await tasks(app, 7);
  assertEquals([task.title, task.done, task.due > "2026", task.due.slice(4)], ["renew", 0, true, "-03-01"]);
  assertEquals((await tasks(app, 7, { done: true })).map((t) => t.title), ["pay"]);
  await set(app, 7, id, { repeat: "" });
  await set(app, 7, id, { done: true });
  assertEquals((await tasks(app, 7)).length, 0);
}));

test("a time in a zone is stored with its offset; a due unreadable is refused", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "call", due: "2026-07-01T09:00[Europe/Zurich]" }))!;
  assertEquals((await tasks(app, 7))[0].due, "2026-07-01T09:00+02:00[Europe/Zurich]");
  assertEquals(await set(app, 7, id, { due: "2026-12-15T09:00[Europe/Zurich]" }), true);
  assertEquals((await tasks(app, 7))[0].due, "2026-12-15T09:00+01:00[Europe/Zurich]");
  assertEquals(await set(app, 7, id, { due: "2026-12-15T09:00[Nowhere/Never]" }), false);
  assertEquals(await add(app, 7, { title: "bad", due: "2026-13-45T09:00[Europe/Zurich]" }), undefined);
}));

import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { add, recent, remove, set } from "@qino/qino/task";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

test("what last changed, what belongs together in one line, a deleted one to restore; nothing for a visitor or who doesn't see them", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    const render = async (userId: number) => String(await cms.node.render({ app, settings: { title: () => "", max: () => 0 } } as never,
      { ctx: { lang: "en", userId, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } } } as never));
    await app.db.table("usr").insert({ id: 7, username: "ada" });
    const [a, b, c] = [await add(app, 7, { title: "<a>" }), await add(app, 7, { title: "b", due: "2026-12-10" }), await add(app, 7, { title: "c" })];
    await recent(app, 7); // all in the log
    await app.db.exec`UPDATE task SET created = created - 7200`;
    await app.db.exec`UPDATE task_log SET time = time - 7200`;
    await set(app, 7, a!, { done: true });
    await set(app, 7, b!, { due: "2026-12-24", priority: 100, usr_id: 7, title: "b2" });
    await remove(app, 7, c!);
    await add(app, 7, { title: "d" });
    const out = await render(7);
    for (const text of ["&lt;a&gt; <u2-ico inline icon=check_circle style=\"color:var(--green)\" role=img title=\"Done\" aria-label=\"Done\">", "</u2-ico> <small>Due: Dec 10 → Dec 24</small>", "Priority: – → high", "Renamed, was “b”", "<s>c</s> <u2-ico inline icon=delete ", "d <u2-ico inline icon=add_circle ", "title=\"Restore\" aria-label=\"Restore\"><u2-ico inline icon=restore_from_trash>", "ada <u2-time"]) assertStringIncludes(out, text);
    assertEquals([out.split("<li").length - 1, out.split("<button").length - 1], [7, 1]); // 4 now, 3 were new before
    // two changes by one user are one line, also with a later one by someone else
    await app.db.exec`DELETE FROM task_log`;
    const time = Math.floor(Date.now() / 1000);
    for (const [usr_id, field] of [[8, "description"], [8, "parent_id"], [7, "repeat"]]) await app.db.table("task_log").insert({ task_id: b, usr_id, time, field, old: "", new: "1" });
    const both = await render(7);
    assertEquals([both.split("<li").length - 1, /"Description changed".*"Moved"/.test(both)], [2, true]);
    assertStringIncludes(await render(8), "Nothing yet.");
    assertStringIncludes(await render(0), "Sign in");
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

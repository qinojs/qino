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
    let seen: { at: number; since: number } | undefined;
    const settings = { "cms.cont.my.tasks.recent": { seen: (value?: typeof seen) => value ? void (seen = value) : seen } };
    const render = async (userId: number) => String(await cms.node.render({ app, settings: { title: () => "", max: () => 0 } } as never,
      { ctx: { lang: "en", userId, settings, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } } } as never));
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
    assertEquals([out.split("<li").length - 1, out.split("<button").length - 1], [8, 1]); // 4 now; 3 were new before, a series
    assertStringIncludes(out, "<summary>3 tasks <u2-ico inline icon=add_circle ");
    assertEquals(out.includes("last visit"), false); // the first one
    // two changes by one user are one line, also with a later one by someone else
    await app.db.exec`DELETE FROM task_log`;
    const time = Math.floor(Date.now() / 1000);
    for (const [usr_id, field] of [[8, "description"], [8, "parent_id"], [7, "repeat"]]) await app.db.table("task_log").insert({ task_id: b, usr_id, time, field, old: "", new: "1" });
    const both = await render(7);
    assertEquals([both.split("<li").length - 1, /"Description changed".*"Moved"/.test(both)], [2, true]);
    // an answer is on a line of its own, below what else happened
    await app.db.exec`DELETE FROM task_log`;
    for (const [field, now] of [["done", "1"], ["answer", "<later>"]]) await app.db.table("task_log").insert({ task_id: b, usr_id: 7, time, field, old: "", new: now });
    const answered = await render(7);
    assertEquals(/title="Done".*<br><u2-ico [^>]*title="Answer"[^>]*>↩<\/u2-ico> <small>&lt;later&gt;<\/small>/.test(answered), true);
    await app.db.exec`DELETE FROM task_log`;
    for (const [usr_id, field] of [[8, "description"], [8, "parent_id"], [7, "repeat"]]) await app.db.table("task_log").insert({ task_id: b, usr_id, time, field, old: "", new: "1" });
    // what someone else did since the last visit is above a line, one's own is no news; it stays while the visit goes on
    seen = { at: time - 7200, since: 0 };
    await app.db.exec`UPDATE task_log SET time = ${time - 9000} WHERE field = ${"repeat"}`;
    for (const visit of [await render(7), await render(7)]) {
      const [news, before] = visit.split("New since your last visit");
      assertEquals([news.includes("Moved"), before.includes("Repeat changed")], [true, true]);
    }
    assertEquals(seen.since, time - 7200);
    await app.db.exec`UPDATE task_log SET usr_id = 7`;
    assertEquals((await render(7)).includes("last visit"), false);
    assertStringIncludes(await render(8), "Nothing yet.");
    assertStringIncludes(await render(0), "Sign in");
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

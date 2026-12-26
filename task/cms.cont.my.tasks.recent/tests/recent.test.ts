import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { add, remove, set } from "@qino/qino/task";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

test("what last happened, each task once, a deleted one to restore; nothing for a visitor or who doesn't see them", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    const render = async (userId: number) => String(await cms.node.render({ app, settings: { title: () => "", max: () => 0 } } as never,
      { ctx: { userId, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } } } as never));
    await app.db.table("usr").insert({ id: 7, username: "ada" });
    const [a, b, c] = [await add(app, 7, { title: "<a>" }), await add(app, 7, { title: "b" }), await add(app, 7, { title: "c" })];
    await app.db.exec`UPDATE task SET created = created - 10, changed = changed - 10`;
    await set(app, 7, a!, { done: true });
    await set(app, 7, b!, { due: "2026-12-24" });
    await remove(app, 7, c!);
    await add(app, 7, { title: "d" });
    const out = await render(7);
    for (const text of ["Done: &lt;a&gt;", "Changed: b", "Deleted: <s>c</s>", "New: d", "ada <u2-time"]) assertStringIncludes(out, text);
    assertEquals([out.split("<li").length - 1, out.split("<button").length - 1], [4, 1]);
    assertStringIncludes(await render(8), "Nothing yet.");
    assertStringIncludes(await render(0), "Sign in");
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

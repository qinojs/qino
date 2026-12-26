import { test } from "node:test";
import { App, fs, invoke, Output, requestStorage, toTools } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import { api } from "../plugin.ts";

test("api: add, share with a group, hand over, and the group member edits", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    const as = async <T>(userId: number, method: string, path: string, input?: Record<string, unknown>) =>
      requestStorage.run(await testContext({ url: "https://site.test/", app, userId, set: { app } }), () => invoke(api, method, path, input)) as Promise<T>;
    for (const id of [7, 8]) await app.db.table("usr").insert({ id, username: `u${id}` });
    await app.db.table("usr_grp").insert({ usr_id: 7, grp_id: 3 });
    await app.db.table("usr_grp").insert({ usr_id: 8, grp_id: 3 });

    const { id } = await as<{ id: number }>(7, "POST", "/tasks", { title: "top" });
    await assertRejects(() => as(8, "PATCH", `/task/${id}`, { done: true }));
    await as(7, "PUT", `/task/${id}/access/3`, { access: 2 });
    assertEquals(await as(8, "GET", `/task/${id}/access`), [{ grp_id: 3, access: 2 }]);
    const people = (await as<{ id: number }[]>(8, "GET", `/task/${id}/people`)).map((p) => p.id);
    assertEquals(people.sort(), [7, 8]);
    await as(8, "PATCH", `/task/${id}`, { usr_id: 8, title: "renamed" });
    assertEquals((await as<{ title: string; usr_id: number }[]>(7, "GET", "/tasks")).map((t) => [t.title, Number(t.usr_id)]), [["renamed", 8]]);
    await as(7, "PUT", `/task/${id}/access/3`, { access: 0 });
    assertEquals(await as(7, "GET", "/tasks"), []);
    await assertRejects(() => as(7, "PUT", `/task/${id}/access/4`, { access: 2 }));

    // a browser gets a sign when a task it sees changes, not for another's
    const out = await as(8, "GET", "/stream").catch((e) => e) as Output;
    const reader = (out.body as ReadableStream<Uint8Array>).getReader(), signs: string[] = [];
    const reading = (async () => {
      for (let r; !(r = await reader.read()).done;) signs.push(new TextDecoder().decode(r.value));
    })();
    const secret = await as<{ id: number }>(7, "POST", "/tasks", { title: "secret" });
    await new Promise((r) => setTimeout(r, 50));
    assertEquals(signs, [": hi\n\n"]);
    await as(7, "PATCH", `/task/${secret.id}`, { usr_id: 0 });
    await as(8, "POST", "/tasks", { title: "own" });
    await new Promise((r) => setTimeout(r, 50));
    assertEquals(signs, [": hi\n\n", "data: \n\n"]);
    await reader.cancel();
    await reading;

    // the tasks right below one, open or done
    const top = await as<{ id: number }>(7, "POST", "/tasks", { title: "list" });
    const step = await as<{ id: number }>(7, "POST", "/tasks", { title: "step", parent_id: top.id });
    await as(7, "POST", "/tasks", { title: "next", parent_id: top.id });
    await as(7, "PATCH", `/task/${step.id}`, { done: true });
    const titles = (list: { title: string }[]) => list.map((t) => t.title);
    assertEquals(titles(await as(7, "GET", "/tasks", { parent_id: top.id })), ["next"]);
    assertEquals(titles(await as(7, "GET", "/tasks", { parent_id: top.id, done: true })), ["step"]);
    assertEquals((await as<{ title: string }>(7, "GET", `/task/${step.id}`)).title, "step");
    await assertRejects(() => as(8, "GET", `/task/${step.id}`));
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("api: every route is a tool of its own name, the list and a task too", () => {
  const names = toTools({ task: api }).map((t) => t.name);
  assertEquals(names.includes("task_tasks_get") && names.includes("task_task_get"), true);
});

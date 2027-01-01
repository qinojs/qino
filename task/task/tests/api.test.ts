import { test } from "node:test";
import { App, fs, invoke, type Output, requestStorage, toTools } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import { add, get, link, links, set, unlink } from "../mod.ts";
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
    assertEquals((await as<{ tasks: { title: string; usr_id: number }[] }>(7, "GET", "/tasks")).tasks.map((t) => [t.title, Number(t.usr_id)]), [["renamed", 8]]);
    await as(7, "PUT", `/task/${id}/access/3`, { access: 0 });
    assertEquals(await as(7, "GET", "/tasks"), { total: 0, tasks: [] });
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
    const titles = ({ tasks }: { tasks: { title: string }[] }) => tasks.map((t) => t.title);
    const needed = async (id: number) => (await as<{ dependencies: { title: string }[] }>(7, "GET", `/task/${id}`)).dependencies.map((d) => d.title);
    assertEquals(titles(await as(7, "GET", "/tasks", { parent_id: top.id })), ["next"]);
    assertEquals(titles(await as(7, "GET", "/tasks", { parent_id: top.id, done: true })), ["step"]);
    assertEquals((await as<{ title: string }>(7, "GET", `/task/${step.id}`)).title, "step");
    await assertRejects(() => as(8, "GET", `/task/${step.id}`));

    // one that depends on another
    const [build, answer] = [await as<{ id: number }>(7, "POST", "/tasks", { title: "build" }), await as<{ id: number }>(7, "POST", "/tasks", { title: "answer" })];
    await as(7, "PUT", `/task/${build.id}/dependencies/${answer.id}`);
    await assertRejects(() => as(7, "PUT", `/task/${answer.id}/dependencies/${build.id}`));
    await assertRejects(() => as(8, "PUT", `/task/${build.id}/dependencies/${answer.id}`));
    assertEquals(await needed(build.id), ["answer"]);
    await as(7, "DELETE", `/task/${build.id}/dependencies/${answer.id}`);
    assertEquals(await needed(build.id), []);

    // a question, answered: the task that depends on it tells
    const ask = { examples: ["In autumn", "Now"] };
    const when = await as<{ id: number }>(7, "POST", "/tasks", { title: "When?", ask });
    await as(7, "PUT", `/task/${build.id}/dependencies/${when.id}`);
    await as(7, "PATCH", `/task/${when.id}`, { answer: "Now", done: true });
    const read = await as<{ ask: unknown; dependencies: { answer: string }[] }>(7, "GET", `/task/${build.id}`);
    assertEquals([read.ask, read.dependencies.map((d) => d.answer)], [null, ["Now"]]);
    assertEquals((await as<{ ask: unknown }>(7, "GET", `/task/${when.id}`)).ask, ask);
    // refused: a value not valid says so, a task of someone else is not there
    const status = (userId: number, method: string, path: string, input: Record<string, unknown>) => as(userId, method, path, input).then(() => 200, (e) => e.status);
    assertEquals([
      await status(7, "PATCH", `/task/${build.id}`, { answer: "x" }), await status(7, "PATCH", `/task/${build.id}`, { due: "soon" }),
      await status(7, "POST", "/tasks", { title: "x", ask: { enum: "Yes" } }), await status(8, "PATCH", `/task/${build.id}`, { title: "x" }),
      await status(8, "POST", "/tasks", { title: "x", parent_id: build.id }),
    ], [400, 400, 400, 404, 404]);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("api: made in one go, found by words, read with what the ones above say, and reported on", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    // deno-lint-ignore no-explicit-any
    const as = async (userId: number, method: string, path: string, input?: Record<string, unknown>): Promise<any> =>
      requestStorage.run(await testContext({ url: "https://site.test/", app, userId, set: { app } }), () => invoke(api, method, path, input));
    for (const id of [7, 8]) {
      await app.db.table("usr").insert({ id, username: `u${id}` });
      await app.db.table("usr_grp").insert({ usr_id: id, grp_id: 3 });
    }
    const { id: top } = await as(7, "POST", "/tasks", { title: "Customers", description: "<p>private</p>" });
    const { id: site } = await as(7, "POST", "/tasks", { title: "Site", description: "<p>Confidential</p>", parent_id: top });
    await as(7, "PUT", `/task/${site}/access/3`, { access: 2 });
    const { id } = await as(7, "POST", "/tasks", { title: "Offer", description: "<p>Ask first</p>", parent_id: site, usr_id: 8, priority: 67, estimate: 30, due: "2999-01-01" });

    const task = await as(7, "GET", `/task/${id}`);
    assertEquals([task.usr_id, task.priority, task.estimate, task.due, task.description], [8, 67, 30, "2999-01-01", "<p>Ask first</p>"]);
    assertEquals(task.above, [{ id: top, title: "Customers", noted: 1 }, { id: site, title: "Site", noted: 1 }]);
    // only as far up as one sees
    assertEquals((await as(8, "GET", `/task/${id}`)).above.map((t: { title: string }) => t.title), ["Site"]);
    assertEquals((await as(7, "GET", `/task/${top}`)).above, []);

    // no one is handed a task they could not see, and none is made for a field unreadable
    await assertRejects(() => as(7, "POST", "/tasks", { title: "x", usr_id: 8 }));
    await assertRejects(() => as(7, "POST", "/tasks", { title: "x", usr_id: 0 }));
    await assertRejects(() => as(7, "POST", "/tasks", { title: "x", parent_id: top, usr_id: 8 }));
    await assertRejects(() => as(7, "POST", "/tasks", { title: "x", priority: 101 }));
    const { id: free } = await as(7, "POST", "/tasks", { title: "Free", parent_id: site, usr_id: 0 });
    assertEquals((await as(8, "GET", `/task/${free}`)).usr_id, 0);

    const found = async (userId: number, search: string) => (await as(userId, "GET", "/tasks", { search })).tasks.map((t: { title: string }) => t.title);
    assertEquals([await found(7, "FIRST offer"), await found(7, "confidential"), await found(8, "private"), await found(7, "offer nothing")], [["Offer"], ["Site"], [], []]);
    const { tasks: list } = await as(7, "GET", "/tasks");
    assertEquals(list.map((t: Record<string, unknown>) => [t.title, t.noted, "description" in t]), [["Customers", 1, false], ["Offer", 1, false], ["Site", 1, false], ["Free", undefined, false]]);

    await as(8, "PATCH", `/task/${id}`, { prepend: "<p>Sent</p>", done: true });
    const done = await as(7, "GET", `/task/${id}`);
    assertEquals([done.description, done.done > 0], ["<p>Sent</p><p>Ask first</p>", true]);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("api: a list of many: the most urgent first, in pages, by who, where and what can be done now", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    // deno-lint-ignore no-explicit-any
    const as = async (method: string, path: string, input?: Record<string, unknown>): Promise<any> =>
      requestStorage.run(await testContext({ url: "https://site.test/", app, userId: 7, set: { app } }), () => invoke(api, method, path, input));
    const titles = async (query: Record<string, unknown>) => (await as("GET", "/tasks", query)).tasks.map((t: { title: string }) => t.title);
    await app.db.table("usr").insert({ id: 7, username: "u7" });
    const { id: top } = await as("POST", "/tasks", { title: "Issues" });
    const { id: area } = await as("POST", "/tasks", { title: "Area", parent_id: top, usr_id: 0 });
    for (let i = 0; i < 60; i++) await as("POST", "/tasks", { title: `step ${i}`, parent_id: area, usr_id: 0 });
    const { id: high } = await as("POST", "/tasks", { title: "high", parent_id: area, usr_id: "me", priority: 100 });
    const { id: waits } = await as("POST", "/tasks", { title: "waits", parent_id: area, usr_id: "me" });
    await as("POST", "/tasks", { title: "later", usr_id: "me", start: "2999-01-01" });
    await as("PUT", `/task/${waits}/dependencies/${high}`);

    const first = await as("GET", "/tasks", { below: top });
    assertEquals([first.total, first.tasks.length, first.tasks[0].title, first.tasks[1].title], [63, 50, "Area", "high"]);
    const rest = await as("GET", "/tasks", { below: top, offset: 50 });
    assertEquals([rest.total, rest.tasks.length], [63, 13]);
    assertEquals(new Set([...first.tasks, ...rest.tasks].map((t) => t.id)).size, 63);
    assertEquals((await as("GET", "/tasks", { max: 1000 })).tasks.length, 65);
    assertEquals(await titles({ usr_id: "me", ready: true }), ["high"]);
    assertEquals((await titles({ usr_id: "0", ready: true, max: 3 })), ["step 0", "step 1", "step 2"]);
    assertEquals((await as("GET", "/tasks", { usr_id: 0, ready: true })).total, 60); // not the area, its steps are open
    // what is not set is left out, but never who is responsible
    const [line] = (await as("GET", "/tasks", { parent_id: top })).tasks;
    assertEquals([line.title, line.usr_id, line.open, line.parent_title, "due" in line, "done" in line], ["Area", 0, 62, "Issues", false, false]);
    assertEquals((await as("GET", `/task/${top}`)).open, 63);
    await as("PATCH", `/task/${high}`, { done: true });
    assertEquals([await titles({ done: true }), await titles({ usr_id: "me", ready: true })], [["high"], ["waits"]]);
    for (const [query, status] of [[{ ready: true, done: true }, 400], [{ usr_id: "you" }, 422]] as const) assertEquals(await as("GET", "/tasks", query).then(() => 200, (e) => e.status), status);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("api: every route is a tool of its own name, the list and a task too", () => {
  const names = toTools({ task: api }).map((t) => t.name);
  assertEquals(names.includes("task_tasks_get") && names.includes("task_task_get"), true);
});

test("a link: its guest works on that task only, nothing else of the app, until it is taken back", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    await app.db.table("usr").insert({ id: 7, username: "u7", active: true });
    const top = (await add(app, 7, { title: "top" }))!, secret = (await add(app, 7, { title: "secret" }))!;
    assertEquals(await link(app, 99, top, "x"), undefined);
    const { id, token } = (await link(app, 7, top, "Life"))!;
    const call = async (path: string, method = "GET", body?: unknown, bearer = token) => {
      const res = await app.handle(new Request(`https://site.test/api/${path}`, {
        method, headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
      }));
      return [res.status, await res.json().catch(() => null), res.headers.get("set-cookie")] as const;
    };
    const [status, list, cookie] = await call("task/tasks");
    assertEquals([status, list.tasks.map((t: { title: string }) => t.title), cookie], [200, ["top"], null]);
    assertEquals((await call("task/tasks", "POST", { title: "below", parent_id: top }))[0], 200);
    assertEquals((await call(`task/task/${secret}`))[0], 404);
    assertEquals((await call(`task/task/${top}/links`, "POST", { name: "y" }))[0] >= 401, true); // gives no access on
    assertEquals((await call("core/usrs"))[0] >= 401, true);
    assertEquals((await call("task/tasks", "GET", undefined, "tl_wrong"))[0], 401);
    const [guest] = (await links(app, 7, top))!;
    assertEquals(guest.name, "Life");
    assertEquals(await set(app, 7, top, { usr_id: 7 }), true);
    const below = Number(await app.db.one`SELECT id FROM task WHERE title = 'below'`);
    assertEquals(Number((await get(app, 7, below))!.created_by), Number(guest.id));
    assertEquals(Number((await get(app, 7, below))!.usr_id), 7); // for who is responsible for the shared task, not for the guest

    assertEquals([await unlink(app, 99, id), await unlink(app, 7, id)], [false, true]);
    assertEquals((await call("task/tasks"))[0], 401);
    assertEquals(await app.db.col`SELECT id FROM usr WHERE id = ${guest.id}`, []);
    assertEquals(await app.db.col`SELECT id FROM grp WHERE type = ${"task.link"}`, []);
    assertEquals((await get(app, 7, below))?.title, "below"); // what the guest did stays
    // gone with its task
    await link(app, 7, secret, "z");
    await app.db.table("task").delete(secret);
    assertEquals(await app.db.col`SELECT id FROM usr WHERE username LIKE 'task.link%'`, []);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

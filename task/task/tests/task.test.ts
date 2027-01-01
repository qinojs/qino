import { test } from "node:test";
import { App, fs, unixTime } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { above, access, add, asks, claim, depend, dependencies, EDIT, find, get, grant, grants, level, purge, recent, remove, restore, rests, set, tasks, urgency } from "../mod.ts";

import { logged } from "../log.ts";

import type { Task } from "../mod.ts";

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
    await logged(app);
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

test("a due that is no date is refused", () => withApp(async (app) => {
  for (const due of ["2026-02-30", "2026-12-24T25:00", "2026-12-24 (soon)", "soon"]) assertEquals(await add(app, 7, { title: "a", due }), undefined);
  for (const due of ["", "2026-02-28", "2026-12-24T09:00[Europe/Zurich]"]) assertEquals(typeof await add(app, 7, { title: "a", due }), "number");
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

test("an hourly task advances once and a failed calculation leaves the whole task open", () => withApp(async (app) => {
  const start = Temporal.Now.zonedDateTimeISO("UTC").add({ days: 1 }).round("hour");
  const id = (await add(app, 7, { title: "check", due: start.toString() }))!;
  const sub = (await add(app, 7, { title: "report", parent_id: id }))!;
  assertEquals(await set(app, 7, id, { repeat: "FREQ=HOURLY", done: true }), true);
  assertEquals((await tasks(app, 7)).map((t) => [t.id, t.due]), [[id, start.add({ hours: 1 }).toString()], [sub, ""]]);
  assertEquals(await set(app, 7, id, { due: "2027-01-01T09:00+00:00", done: true }), false);
  assertEquals((await tasks(app, 7)).map((t) => t.id), [id, sub]);
  assertEquals(await set(app, 7, id, { repeat: "FREQ=HOURLY;COUNT=1", done: true }), true);
  assertEquals(await tasks(app, 7), []);
}));

test("a counted series ends after its count, however often it is done", () => withApp(async (app) => {
  const start = Temporal.Now.plainDateISO().add({ days: 1 });
  const id = (await add(app, 7, { title: "pill", due: start.toString() }))!;
  await set(app, 7, id, { repeat: "FREQ=DAILY;COUNT=2", done: true });
  assertEquals((await tasks(app, 7)).map((t) => [t.due, t.repeat]), [[start.add({ days: 1 }).toString(), "FREQ=DAILY;COUNT=1"]]);
  await set(app, 7, id, { done: true });
  assertEquals(await tasks(app, 7), []);
}));

test("a time in a zone is stored with its offset; a due unreadable is refused", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "call", due: "2026-07-01T09:00[Europe/Zurich]" }))!;
  assertEquals((await tasks(app, 7))[0].due, "2026-07-01T09:00+02:00[Europe/Zurich]");
  assertEquals(await set(app, 7, id, { due: "2026-12-15T09:00[Europe/Zurich]" }), true);
  assertEquals((await tasks(app, 7))[0].due, "2026-12-15T09:00+01:00[Europe/Zurich]");
  assertEquals(await set(app, 7, id, { due: "2026-12-15T09:00[Nowhere/Never]" }), false);
  assertEquals(await add(app, 7, { title: "bad", due: "2026-13-45T09:00[Europe/Zurich]" }), undefined);
}));

test("a priority from 0 to HIGH, nothing beyond; an estimate in minutes", () => withApp(async (app) => {
  const id = (await add(app, 1, { title: "a" }))!;
  assertEquals(await set(app, 1, id, { priority: 80 }), true);
  assertEquals(await set(app, 1, id, { priority: 101 }), false);
  assertEquals((await tasks(app, 1))[0].priority, 80);
  assertEquals([0, 10, 20, 50, 80, 100].map(level), [0, 0, 1, 2, 2, 3]);
  assertEquals(await set(app, 1, id, { estimate: 30 }), true);
  assertEquals(await set(app, 1, id, { estimate: -5 }), false);
  assertEquals((await tasks(app, 1))[0].estimate, 30);
}));

test("urgency: the due nearing, being new, quick, the priority", () => {
  const day = (days: number) => Temporal.Now.plainDateISO().add({ days }).toString();
  // beyond a task without a priority, which counts 1.5
  const u = (task: Partial<Task>) => (urgency({ due: "", created: 0, priority: 0, estimate: 0, ...task } as Task) - 1.5).toFixed(1);
  assertEquals(u({}), "0.0");
  assertEquals(u({ due: day(0) }), "3.9");
  assertEquals(u({ due: day(7) }), "1.5");
  assertEquals(Number(u({ due: day(-3) })) > Number(u({ due: day(0) })), true);
  assertEquals(u({ created: unixTime() }), "4.0");
  assertEquals(u({ created: unixTime() - 4 * 3600 }), "2.0");
  assertEquals(u({ priority: 100 }), "1.5");
  assertEquals(u({ estimate: 15 }), "1.2");
  assertEquals(u({ estimate: 60 }), "0.5");
});

test("urgency: each priority up weighs it, none halves; a due not set comes from above, counting less", () => {
  const task = (id: number, parent_id: number, more: Partial<Task> = {}) => ({ id, parent_id, due: "", created: 0, priority: 0, estimate: 0, ...more }) as Task;
  const issues = task(1, 0, { priority: 50, due: Temporal.Now.plainDateISO().toString() });
  const byId = new Map([[1, issues]]);
  assertEquals(urgency(task(2, 1, { priority: 100 }), byId).toFixed(2), (3 * .75 + Math.log2(15) * .8).toFixed(2));
  assertEquals(urgency(task(2, 1), byId).toFixed(2), (3 * .75 * .5 + Math.log2(15) * .8).toFixed(2));
  assertEquals(urgency(task(2, 1)), 1.5);
});

test("of several taking a task no one is responsible for, one gets it", () => withApp(async (app) => {
  for (const usr_id of [7, 8]) await app.db.table("usr_grp").insert({ usr_id, grp_id: 3 });
  const id = (await add(app, 7, { title: "a" }))!;
  await grant(app, 7, id, 3, EDIT);
  assertEquals(await claim(app, 8, id), false); // someone is responsible
  await set(app, 7, id, { usr_id: 0 });
  assertEquals(await claim(app, 9, id), false); // may not edit it
  assertEquals((await Promise.all([7, 8, 7, 8].map((usr) => claim(app, usr, id)))).filter(Boolean).length, 1);
  await set(app, 7, id, { usr_id: 0, done: true });
  assertEquals(await claim(app, 8, id), false);
}));

test("deleted tasks are gone everywhere, come back together, and go for good after a while", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!, a = (await add(app, 7, { title: "a", parent_id: top }))!;
  const b = (await add(app, 7, { title: "b", parent_id: top }))!, c = (await add(app, 7, { title: "c", parent_id: b }))!;
  const titles = async () => (await tasks(app, 7)).map((t) => t.title).sort().join();

  await app.db.exec`UPDATE task SET deleted = 5 WHERE id = ${a}`; // deleted earlier, by itself
  assertEquals([await remove(app, 8, top), await remove(app, 7, top)], [false, true]);
  assertEquals([await titles(), await get(app, 7, c), await access(app, 7, top), await add(app, 7, { title: "x", parent_id: b })], ["", undefined, 0, undefined]);
  assertEquals((await recent(app, 7)).map((t) => [t.title, t.field])[0], ["top", "deleted"]); // told once
  // not one below a deleted one, not another's; what was deleted before stays deleted
  assertEquals([await restore(app, 7, b), await restore(app, 8, top), await restore(app, 7, top)], [false, false, true]);
  assertEquals(await titles(), "b,c,top");
  assertEquals([await restore(app, 7, a), await restore(app, 7, a), await titles()], [true, false, "a,b,c,top"]);

  // done along with the one above: told once, by who did it
  await set(app, 7, top, { done: true });
  assertEquals((await recent(app, 7)).filter((t) => t.field === "done").map((t) => [t.title, t.usr_id]), [["top", 7]]);

  await remove(app, 7, b);
  await purge(app);
  assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM task`), 4);
  await app.db.exec`UPDATE task SET deleted = 5 WHERE deleted > 0`;
  await purge(app);
  assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM task`), 2);
}));

test("the log: what one changes about a field within an hour is one entry, none if it is back as it was", () => withApp(async (app) => {
  const told = async (usrId = 7) => (await recent(app, usrId)).map((e) => [e.field, e.old, e.new, e.usr_id]);
  const id = (await add(app, 7, { title: "a" }))!;
  await set(app, 7, id, { title: "b", due: "2026-12-24" }); // still part of adding it
  assertEquals(await told(), [["added", "", "1", 7]]);
  await app.db.exec`UPDATE task SET created = created - 7200`;
  await app.db.exec`UPDATE task_log SET time = time - 7200`;

  await set(app, 7, id, { title: "c", priority: 0 }); // no change to the priority
  await set(app, 7, id, { title: "d" });
  await set(app, 7, id, { description: "<p>secret</p>" });
  assertEquals((await told()).slice(1, 2), [["title", "b", "d", 7]]);
  assertEquals((await told())[0].slice(1).includes("<p>secret</p>"), false);
  await set(app, 7, id, { title: "b", description: "" });
  assertEquals(await told(), [["added", "", "1", 7]]);

  // done and open again: as if nothing happened; by someone else, or later: told
  await set(app, 7, id, { done: true });
  await set(app, 7, id, { done: false });
  assertEquals((await told()).length, 1);
  await set(app, 7, id, { usr_id: 0 });
  assertEquals((await told()).length, 0); // no longer theirs to see
  await app.db.exec`UPDATE task SET usr_id = 8`;
  await set(app, 8, id, { due: "2027-01-04" });
  await logged(app);
  await app.db.exec`UPDATE task_log SET time = time - 7200`;
  await set(app, 8, id, { due: "2026-12-24" });
  assertEquals((await told(8)).filter(([field]) => field === "due"), [["due", "2027-01-04", "2026-12-24", 8], ["due", "2026-12-24", "2027-01-04", 8]]);

  // a repeating one done: when it is due next; what is old goes
  await set(app, 8, id, { repeat: "FREQ=YEARLY" });
  await set(app, 8, id, { done: true });
  assertEquals((await told(8))[0].slice(0, 3), ["done", "", "2027-12-24"]);
  await logged(app);
  await app.db.exec`UPDATE task_log SET time = 5`;
  await purge(app);
  assertEquals(await told(8), []);
}));

test("a task is blocked while one it depends on is open; the tasks below it are not", () => withApp(async (app) => {
  const make = async (title: string, parent_id = 0) => (await add(app, 7, { title, parent_id }))!;
  const blocked = async () => (await tasks(app, 7)).filter((t) => t.blocked).map((t) => t.title).sort();
  const site = await make("site"), build = await make("build", site), answer = await make("answer", site), ask = await make("ask", site);
  const logo = await make("logo"), draft = await make("draft", logo);
  assertEquals(await blocked(), []);
  assertEquals([await depend(app, 7, site, answer), await depend(app, 7, answer, ask), await depend(app, 7, build, answer)], [true, true, true]);
  assertEquals(await blocked(), ["answer", "build", "site"]);
  await depend(app, 7, build, answer, false);
  assertEquals(await blocked(), ["answer", "site"]);
  await depend(app, 7, build, answer);
  assertEquals((await dependencies(app, 7, site))!.map((n) => [n.title, Number(n.done)]), [["answer", 0]]);

  // no circle: itself, one above, one that depends on it, directly, by way of others or of a task below
  assertEquals(await depend(app, 7, site, site), false);
  assertEquals(await depend(app, 7, build, site), false);
  assertEquals(await depend(app, 7, ask, answer), false);
  assertEquals(await depend(app, 7, ask, site), false);
  assertEquals([await depend(app, 7, draft, build), await depend(app, 7, build, logo)], [true, false]);
  await depend(app, 7, draft, build, false);

  // no one claims it, until the last one it depends on is done, or gone
  await set(app, 7, build, { usr_id: 0 });
  assertEquals(await claim(app, 7, build), false);
  await set(app, 7, answer, { done: true }); // blocked itself, by hand it can be done
  assertEquals(await blocked(), []);
  assertEquals(await claim(app, 7, build), true);
  await set(app, 7, answer, { done: false });
  assertEquals(await blocked(), ["answer", "build", "site"]);
  await remove(app, 7, answer);
  assertEquals(await blocked(), []);

  // a repeating one counts as done each time
  await set(app, 7, logo, { repeat: "FREQ=YEARLY", due: "2026-12-24" });
  await depend(app, 7, build, logo);
  assertEquals(await blocked(), ["build"]);
  await set(app, 7, logo, { done: true });
  assertEquals(await blocked(), []);
  assertEquals((await recent(app, 7)).some((e) => e.field === "dependencies"), true);
}));

test("only between tasks one may edit; one no longer seen shows without its title", () => withApp(async (app) => {
  const mine = (await add(app, 7, { title: "mine" }))!, other = (await add(app, 8, { title: "secret" }))!;
  assertEquals([await depend(app, 7, mine, other), await depend(app, 8, mine, other)], [false, false]);
  await app.db.table("task_dependency").insert({ task_id: mine, depends_on_id: other });
  assertEquals((await dependencies(app, 7, mine))!.map((n) => n.title), [""]);
  assertEquals(await dependencies(app, 8, mine), undefined);
  await app.db.table("task").delete(other);
  assertEquals(await dependencies(app, 7, mine), []);
  assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM task_dependency`), 0);
}));

test("a task rests until its start; without a due that counts, and repeating moves it on", () => withApp(async (app) => {
  const day = (days: number) => Temporal.Now.plainDateISO().add({ days }).toString();
  const id = (await add(app, 7, { title: "blog", start: day(10) }))!, now = (await add(app, 7, { title: "now", start: day(0) }))!;
  const row = async (id: number) => (await get(app, 7, id))!;
  assertEquals([rests(await row(id)), rests(await row(now)), rests({ start: "" })], [true, false, false]);
  assertEquals([await add(app, 7, { title: "x", start: "soon" }), await set(app, 7, id, { start: "2026-02-30" })], [undefined, false]);

  await app.db.exec`UPDATE task SET usr_id = 0`;
  assertEquals([await claim(app, 7, id), await claim(app, 7, now)], [false, false]); // not theirs to see
  await app.db.table("usr_grp").insert({ usr_id: 7, grp_id: 3 });
  for (const task_id of [id, now]) await app.db.table("task_access").insert({ task_id, grp_id: 3, access: EDIT });
  assertEquals([await claim(app, 7, id), await claim(app, 7, now)], [false, true]);

  const u = (task: Partial<Task>) => urgency({ start: "", due: "", created: 0, priority: 0, estimate: 0, ...task } as Task);
  assertEquals(u({ start: day(3) }), u({ due: day(3) }));
  assertEquals(u({ start: day(3), due: day(9) }), u({ due: day(9) }));

  // done before its time: the one after; with a due, both, as far apart as before
  await set(app, 7, id, { repeat: "FREQ=WEEKLY", done: true });
  assertEquals([(await row(id)).start, (await row(id)).due, Number((await row(id)).done)], [day(17), "", 0]);
  await set(app, 7, id, { due: day(20) });
  await set(app, 7, id, { done: true });
  assertEquals([(await row(id)).start, (await row(id)).due], [day(24), day(27)]);
}));

test("a question: its answer holds for what depends on it, only one it allows is taken", () => withApp(async (app) => {
  const area = (await add(app, 7, { title: "area" }))!, build = (await add(app, 7, { title: "build", parent_id: area }))!;
  const when = (await add(app, 7, { title: "When?", ask: { examples: ["In autumn", "Now"] } }))!;
  const sure = (await add(app, 7, { title: "Sure?", ask: { enum: ["Yes", "No"] } }))!;
  assertEquals(await add(app, 7, { title: "bad", ask: { enum: [1] } as never }), undefined);
  assertEquals([asks((await get(app, 7, when))!), asks((await get(app, 7, build))!)], [{ examples: ["In autumn", "Now"] }, null]);
  await depend(app, 7, area, when);
  await depend(app, 7, build, sure);
  assertEquals((await above(app, 7, build)).map((a) => Number(a.noted)), [0]);

  assertEquals(await set(app, 7, build, { answer: "x" }), false); // no question
  assertEquals(await set(app, 7, sure, { answer: "Maybe", done: true }), false);
  assertEquals(await set(app, 7, sure, { answer: "Yes", done: true }), true);
  assertEquals(await set(app, 7, when, { answer: "In May", done: true }), true);
  assertEquals((await dependencies(app, 7, build))!.map((d) => [d.title, d.answer, !!d.done]), [["Sure?", "Yes", true]]);
  assertEquals((await above(app, 7, build)).map((a) => Number(a.noted)), [1]); // an answer to read there
  assertEquals((await find(app, 7, { done: true, search: "may" })).tasks.map((t) => t.title), ["When?"]);

  assertEquals(await set(app, 7, when, { ask: { enum: [] } }), true); // an ordinary task again
  const { ask, answer } = (await get(app, 7, when))!;
  assertEquals([ask, answer], ["", ""]);
}));

test("the answer of a question no longer seen is not told", () => withApp(async (app) => {
  for (const usr_id of [7, 8]) await app.db.table("usr_grp").insert({ usr_id, grp_id: 3 });
  const mine = (await add(app, 7, { title: "mine" }))!, ask = (await add(app, 8, { title: "Salary?", ask: {} }))!;
  await grant(app, 8, ask, 3, EDIT);
  await depend(app, 7, mine, ask);
  await set(app, 8, ask, { answer: "a lot", done: true });
  assertEquals((await dependencies(app, 7, mine))![0].answer, "a lot");
  await grant(app, 8, ask, 3, 0);
  assertEquals((await dependencies(app, 7, mine))!.map((d) => [d.title, d.answer]), [["", ""]]);
}));

test("an answer is told with the task done, also of one's own question just asked", () => withApp(async (app) => {
  const fields = async (id: number) => (await recent(app, 7)).filter((e) => e.task_id === id && e.field !== "added").map((e) => [e.field, e.new]).reverse();
  const id = (await add(app, 7, { title: "When?", ask: {} }))!;
  await set(app, 7, id, { title: "When exactly?" });
  await set(app, 7, id, { answer: "Now", done: true });
  assertEquals(await fields(id), [["answer", "Now"], ["done", "1"]]);
  const yearly = (await add(app, 7, { title: "Again?", ask: {}, due: "2026-12-24", repeat: "FREQ=YEARLY" }))!;
  await set(app, 7, yearly, { answer: "Yes", done: true });
  assertEquals((await fields(yearly))[0], ["answer", "Yes"]);
}));

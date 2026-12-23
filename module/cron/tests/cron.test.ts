import { test } from "node:test";
import { App as QinoApp, Db, fs } from "@qino/qino";
import { assert, assertEquals, assertThrows, Emitter } from "@qino/qino/tests";

import { run, status, trigger } from "../mod.ts";
import { init } from "../plugin.ts";
import { nextRun, scheduleKey, validateJob } from "../calendar.ts";
import { Scheduler } from "../scheduler.ts";

import type { App } from "@qino/qino";
import type { Job } from "../mod.ts";

const noop = () => {};
const job = (every: Job["every"], options: Partial<Job> = {}): Job => ({ every, run: noop, ...options } as Job);
const unix = (iso: string) => Date.parse(iso) / 1000;
const UTC = { timeZone: "UTC" };

test("cron schedules intervals, hours, and zoned daily times", () => {
  assertEquals(nextRun(job(90), 100, UTC), 190);
  assertEquals(nextRun(job(90, { jitter: 30 }), 100, { ...UTC, random: () => 0 }), 160);
  assert(nextRun(job(90, { jitter: 30 }), 100, { ...UTC, random: () => 0.999999 }) < 220);
  assertEquals(nextRun(job("hour"), unix("2026-01-01T12:34:56Z"), UTC), unix("2026-01-01T13:00:00Z"));
  assertEquals(
    nextRun(job("day", { at: { hour: 3 } }), unix("2026-01-01T20:00:00Z"), { timeZone: "Europe/Zurich" }),
    unix("2026-01-02T02:00:00Z"),
  );
});

test("cron applies and persists jitter around a daily time", () => {
  const now = unix("2026-01-01T20:00:00Z");
  const daily = job("day", { at: { hour: 3 }, jitter: 2 * 60 * 60 });
  const first = nextRun(daily, now, { timeZone: "Europe/Zurich", random: () => 0 });
  const last = nextRun(daily, now, { timeZone: "Europe/Zurich", random: () => 0.999999 });
  assertEquals(first, unix("2026-01-02T00:00:00Z"));
  assert(last >= first);
  assert(last < unix("2026-01-02T04:00:00Z"));
});

test("cron positions jobs within hours and weeks", () => {
  const hourly = job("hour", { at: { minute: 27, second: 30 }, jitter: 5 * 60 + 30 });
  const noon = unix("2026-01-01T12:00:00Z");
  assertEquals(nextRun(hourly, noon, { ...UTC, random: () => 0 }), unix("2026-01-01T12:22:00Z"));
  assert(nextRun(hourly, noon, { ...UTC, random: () => 0.999999 }) < unix("2026-01-01T12:33:00Z"));
  assertEquals(nextRun(hourly, unix("2026-01-01T12:23:00Z"), { ...UTC, nextPeriod: true, random: () => 0 }), unix("2026-01-01T13:22:00Z"));

  // a run in the slot's early half serves that slot: the next one is a period later
  const monday = job("week", { jitter: 43200 });
  const early = nextRun(monday, unix("2026-12-12T12:00:00Z"), { ...UTC, random: () => 0.2 });
  assertEquals(early, unix("2026-12-13T16:48:00Z"));
  assertEquals(nextRun(monday, early, { ...UTC, nextPeriod: true, random: () => 0 }), unix("2026-12-20T12:00:00Z"));
  const midnight = job("day", { jitter: 3600 });
  assertEquals(nextRun(midnight, unix("2026-01-01T23:30:00Z"), { ...UTC, nextPeriod: true, random: () => 0 }), unix("2026-01-02T23:00:00Z"));
  const full = job("hour", { jitter: 600 });
  assertEquals(nextRun(full, unix("2026-01-01T12:55:00Z"), { ...UTC, nextPeriod: true, random: () => 0 }), unix("2026-01-01T13:50:00Z"));

  const sunday = job("week", { at: { weekday: "sunday", hour: 12 }, jitter: 12 * 60 * 60 });
  const zurich = { timeZone: "Europe/Zurich" };
  assertEquals(nextRun(sunday, unix("2026-03-28T12:00:00Z"), { ...zurich, random: () => 0 }), unix("2026-03-28T23:00:00Z"));
  assert(nextRun(sunday, unix("2026-03-28T12:00:00Z"), { ...zurich, random: () => 0.999999 }) < unix("2026-03-29T22:00:00Z"));
});

test("cron rejects invalid schedules", () => {
  const invalid = (value: unknown) => validateJob("test:invalid", value as Job);
  assertThrows(() => invalid({ run: noop }), Error, "every must be");
  assertThrows(() => invalid({ every: "day", at: { minute: 60 }, run: noop }), Error, "at.minute");
  assertThrows(() => invalid({ every: "hour", at: { hour: 3 }, run: noop }), Error, "at.hour");
  assertThrows(() => invalid({ every: 60, jitter: 31, run: noop }), Error, "at most half");
});

test("cron fingerprints only settings relevant to the cadence", () => {
  assertEquals(scheduleKey(job(60), "UTC"), scheduleKey(job(60), "Europe/Zurich"));
  assertEquals(scheduleKey(job("week"), "UTC"), scheduleKey(job("week", { at: { weekday: "monday" } }), "UTC"));
  assert(scheduleKey(job("day"), "UTC") !== scheduleKey(job("day"), "Europe/Zurich"));
});

test("cron reaches the scheduler only while the module is linked", () => {
  assertThrows(() => run({} as App), Error, "not linked");
});

test("cron discovers manifest jobs, leases a due run, and stores its result", async () => {
  let runs = 0;
  const id = "test.jobs:refresh";
  const cron = { refresh: { every: 60, run: () => { runs++; } } } satisfies Record<string, Job>;
  const { app, db, ctrl } = await createTestApp(cron);
  const nextRunOf = async () => Number(await db.one`SELECT next_run FROM cron_job WHERE id = ${id}`);
  try {
    assertEquals((await run(app)).ran, []); // seeded one interval ahead, nothing due yet

    const scheduled = await nextRunOf();
    assertEquals((await trigger(app, id)).ran, [id]);
    assertEquals(runs, 1);
    assertEquals(await nextRunOf(), scheduled); // a forced run keeps the pending slot

    await db.exec`UPDATE cron_job SET next_run = ${0} WHERE id = ${id}`;
    const [a, b] = await Promise.all([run(app), run(app)]);
    assertEquals(a.ran, [id]);
    assertEquals(b.ran, [id]); // concurrent callers share one run
    assertEquals(runs, 2);

    const row = (await status(app)).find((v) => v.id === id)!;
    assertEquals(row.active, true);
    assertEquals(row.running, false);
    assertEquals(row.failures, 0);
    assert(Number(row.lastSuccess) > 0);
    assert(row.nextRun > Number(row.lastSuccess));

    // Two schedulers on the same table: only one may claim the lease.
    await db.exec`UPDATE cron_job SET next_run = ${0} WHERE id = ${id}`;
    const ctrlA = new AbortController(), ctrlB = new AbortController();
    const a2 = new Scheduler(app), b2 = new Scheduler(app);
    await Promise.all([a2.init(ctrlA.signal), b2.init(ctrlB.signal)]);
    const competing = await Promise.all([a2.run(), b2.run()]);
    ctrlA.abort();
    ctrlB.abort();
    assertEquals(runs, 3);
    assertEquals(competing.flatMap((v) => v.ran), [id]);
  } finally {
    ctrl.abort();
    await db.close();
  }
});

test("cron records failures, retries, recovery, and timeouts", async () => {
  let behavior: "fail" | "timeout" | "succeed" = "fail";
  const cron = {
    unstable: {
      every: 60,
      timeout: 1,
      run(_app: App, { signal }: { signal: AbortSignal }) {
        if (behavior === "fail") throw new Error("broken");
        if (behavior === "timeout") {
          return new Promise((_, reject) => {
            const keepAlive = setTimeout(noop, 2_000);
            signal.addEventListener("abort", () => {
              clearTimeout(keepAlive);
              reject(signal.reason);
            }, { once: true });
          });
        }
      },
    },
  } satisfies Record<string, Job>;
  const { app, db, ctrl } = await createTestApp(cron);
  const id = "test.jobs:unstable";
  const due = () => db.exec`UPDATE cron_job SET next_run = ${0} WHERE id = ${id}`;
  const consoleError = console.error;
  console.error = noop;
  try {
    await run(app);
    await due();
    assertEquals((await run(app)).failed[id], "Error: broken");
    let row = (await status(app)).find((v) => v.id === id)!;
    assertEquals(row.failures, 1);
    assertEquals(row.lastError, "Error: broken");

    behavior = "succeed";
    await due();
    assertEquals((await run(app)).ran, [id]);
    row = (await status(app)).find((v) => v.id === id)!;
    assertEquals(row.failures, 0);
    assertEquals(row.lastError, undefined);
    const succeededAt = row.lastSuccess;
    assert(succeededAt);

    behavior = "timeout";
    await due();
    assert((await run(app)).failed[id].startsWith("TimeoutError:"));
    row = (await status(app)).find((v) => v.id === id)!;
    assertEquals(row.lastSuccess, succeededAt); // a failure must not clear the last success
  } finally {
    console.error = consoleError;
    ctrl.abort();
    await db.close();
  }
});

test("cron fires cron:hour and cron:day, in its timezone; a failing listener is not retried", async () => {
  const app = new QinoApp({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.modules.add(new URL("../plugin.ts", import.meta.url));
  await app.init();
  const consoleError = console.error;
  console.error = noop;
  try {
    await app.settings.cron.timezone("Pacific/Kiritimati"); // UTC+14: another date than UTC most of the day
    const heard: Record<string, Record<string, unknown>> = {};
    const calls: string[] = [];
    app.on("cron:hour", () => { calls.push("hour failed"); return Promise.reject(new Error("broken")); });
    app.on("cron:hour", (e) => { calls.push("hour"); heard.hour = e; });
    app.on("cron:day", () => { calls.push("day failed"); throw new Error("broken"); });
    app.on("cron:day", (e) => { calls.push("day"); heard.day = e; });
    assertEquals((await trigger(app, "cron:hour")).ran, ["cron:hour"]);
    assertEquals((await trigger(app, "cron:day")).ran, ["cron:day"]);
    assertEquals(calls, ["hour failed", "hour", "day failed", "day"]);
    const zoned = Temporal.Instant.fromEpochMilliseconds(Number(heard.hour.time) * 1000).toZonedDateTimeISO("Pacific/Kiritimati");
    assertEquals([heard.hour.hour, heard.hour.date], [zoned.hour, zoned.toPlainDate().toString()]);
    assertEquals(Object.keys(heard.day), ["time", "date", "weekday", "hour"]);
    assert(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"].includes(String(heard.day.weekday)));
  } finally {
    console.error = consoleError;
    await new Promise((r) => setTimeout(r, 60)); // the session writes 50 ms later
    await app.db.close();
  }
});

async function createTestApp(cron: Record<string, Job>) {
  const db = new Db("sqlite::memory:");
  await db.query`CREATE TABLE cron_job (
    id TEXT PRIMARY KEY, schedule_key TEXT NOT NULL, next_run INTEGER NOT NULL,
    lock_id TEXT NOT NULL, locked_until INTEGER NOT NULL, last_started INTEGER NOT NULL,
    last_finished INTEGER NOT NULL, last_success INTEGER NOT NULL, duration_ms INTEGER NOT NULL,
    failures INTEGER NOT NULL, last_error TEXT NOT NULL
  )`;
  await db.loadTables();
  const plugin = { cron };
  const mod = { name: "test.jobs", dependencies: [], plugin }; // jobs run without depending on cron
  const events = new Emitter<Record<string, Record<string, unknown>>>();
  const app = {
    db,
    settings: { cron: { pollSeconds: 60, timezone: "UTC" } },
    modules: { linked: () => [mod] },
    on: events.on.bind(events),
  } as unknown as App;
  const ctrl = new AbortController();
  await init(app, { signal: ctrl.signal });
  return { app, db, ctrl };
}

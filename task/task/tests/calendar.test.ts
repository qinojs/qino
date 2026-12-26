import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { entries } from "@qino/qino/calendar";
import { assertEquals, testContext } from "@qino/qino/tests";

import { add, set } from "../mod.ts";

test("calendar: the open tasks one sees, due in the period", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    await add(app, 7, { title: "day", due: "2026-12-24" });
    await add(app, 7, { title: "moment", due: "2026-12-23T09:30:00+01:00" });
    await add(app, 7, { title: "no zone", due: "2026-12-23T09:30" });
    await add(app, 7, { title: "later", due: "2027-01-10" });
    await add(app, 7, { title: "start", start: "2026-12-26" });
    await add(app, 7, { title: "start, due later", start: "2026-12-26", due: "2027-01-10" });
    await add(app, 7, { title: "none" });
    const done = (await add(app, 7, { title: "done", due: "2026-12-24" }))!;
    await set(app, 7, done, { done: true });
    await add(app, 8, { title: "other's", due: "2026-12-24" });

    const period = { start: "2026-12-21T00:00:00+01:00", end: "2026-12-28T00:00:00+01:00", timeZone: "Europe/Zurich", sources: ["task"] };
    const ctx = await testContext({ url: "https://site.test/", app, userId: 7, set: { app } });
    const found = await requestStorage.run(ctx, () => entries(ctx, period));
    assertEquals(found.map(({ title, start, end, source }) => [title, start, end, source]), [
      ["moment", "2026-12-23T09:30:00+01:00", "2026-12-23T09:30:00+01:00", "task"],
      ["day", "2026-12-24", "2026-12-25", "task"],
      ["start", "2026-12-26", "2026-12-27", "task"],
    ]);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

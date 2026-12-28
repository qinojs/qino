import { test } from "node:test";
import { App, fs, requestStorage, toTools } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";
import { configure, save } from "@qino/qino/iot";

import { history } from "../mod.ts";
import { api } from "../api.ts";

const period = { start: "2026-10-03T02:00:00+02:00", end: "2026-10-04T02:00:00+02:00", source: "provider" as const };

test("IoT history resolves persisted datapoints, validates periods and protects upstream access", async () => {
  const dir = await fs.tempDir({ prefix: "qino-iot-history-test-" }), app = new App({ dir, db: "sqlite::memory:" });
  await fs.write(`${dir}/plugin.ts`, `export const iotProvider = {
    name: "archive", entities: async () => [], actions: async () => [], call: async () => null,
    history: async (_app, _id, entity, period) => [{ id: entity, name: entity, state: 0, available: true, attributes: {}, updated: period.start }],
  };`);
  for (const name of ["iot", "iot.history"]) app.modules.add(new URL(`../../${name}/plugin.ts`, import.meta.url));
  app.modules.add(new URL(`file://${dir}/plugin.ts`), "fake.adapter");
  try {
    await app.init();
    const provider = await save(app, { name: "Archive", adapter: "archive" }), id = await configure(app, { provider, entity: "same" });
    assertEquals((await history(app, id, period)).samples, [{ time: Date.parse(period.start), value: 0 }]);
    await assertRejects(() => history(app, id, { ...period, end: period.start }), Error, "precede");
    await assertRejects(() => history(app, id, { ...period, start: "2026-10-03T00:00:00" }), Error, "timezone");
    await assertRejects(() => history(app, id, { ...period, width: 0 }), Error, "width");
    await assertRejects(() => history(app, id, { ...period, maxGap: -1 }), Error, "gap");
    const read = toTools({ "iot.history": api })[0], user = await testContext({ app, set: { app, user: { id: 7, superuser: true } } });
    await requestStorage.run(user, async () => {
      assertEquals(((await read.execute({ datapoint: id, ...period }, user)) as { samples: unknown[] }).samples.length, 1);
      await assertRejects(() => read.execute({ datapoint: id }, user), Error, "Validation failed");
    });
    const guest = await testContext({ app, set: { app } });
    await requestStorage.run(guest, () => assertRejects(() => read.execute({ datapoint: id, ...period }, guest), Error, "Access denied"));
  } finally { await app.db.close(); await fs.remove(dir, { recursive: true }); }
});

test("upstream history uses period-start baseline for consumption and omits min/max on consumption buckets", async () => {
  const dir = await fs.tempDir({ prefix: "qino-iot-history-base-" }), app = new App({ dir, db: "sqlite::memory:" });
  const t0 = Date.parse("2026-10-03T00:00:00Z");
  await fs.write(`${dir}/plugin.ts`, `export const iotProvider = {
    name: "archive", entities: async () => [], actions: async () => [], call: async () => null,
    history: async (_app, _id, entity) => [
      { id: entity, name: entity, state: "100", unit: "kWh", available: true, attributes: {}, updated: "${new Date(t0 - 10_000).toISOString()}" },
      { id: entity, name: entity, state: "105", unit: "kWh", available: true, attributes: {}, updated: "${new Date(t0 + 10_000).toISOString()}" },
      { id: entity, name: entity, state: "112", unit: "kWh", available: true, attributes: {}, updated: "${new Date(t0 + 20_000).toISOString()}" },
    ],
  };`);
  for (const name of ["iot", "iot.history"]) app.modules.add(new URL(`../../${name}/plugin.ts`, import.meta.url));
  app.modules.add(new URL(`file://${dir}/plugin.ts`), "fake.adapter");
  try {
    await app.init();
    const provider = await save(app, { name: "Archive", adapter: "archive" });
    const id = await configure(app, { provider, entity: "meter", unit: "kWh" });
    const range = { start: new Date(t0).toISOString(), end: new Date(t0 + 60_000).toISOString(), source: "provider" as const, consumption: true };
    assertEquals((await history(app, id, range)).samples, [
      { time: t0 + 10_000, value: 5, gap: false },
      { time: t0 + 20_000, value: 7, gap: false },
    ]);
    assertEquals((await history(app, id, { ...range, width: 1 })).samples, [
      { time: t0, value: 12, count: 2, gap: false },
    ]);
  } finally { await app.db.close(); await fs.remove(dir, { recursive: true }); }
});

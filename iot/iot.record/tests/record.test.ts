import { test } from "node:test";
import { App, fs, requestStorage, toTools } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";
import { reported, observed, configure, datapoint, save, value } from "@qino/qino/iot";
import { history } from "@qino/qino/iot.history";

import { record } from "../mod.ts";
import { api, cron } from "../plugin.ts";

import type { Adapter } from "@qino/qino/iot";

const start = Date.parse("2026-01-01T00:00:00Z");
const period = { start: new Date(start).toISOString(), end: new Date(start + 3600_000).toISOString(), source: "local" as const };

async function fixture() {
  const dir = await fs.tempDir({ prefix: "qino-iot-record-test-" }), app = new App({ dir, db: "sqlite::memory:" });
  await fs.write(`${dir}/plugin.ts`, `
export const iotProvider = {
  name: "fake", schema: { type: "object", properties: { url: { type: "string" } } },
  entities: async () => [], actions: async () => [], call: async () => null,
  history: async (_app, _provider, id, period) => [{ id, name: id, state: 73, unit: "°C", attributes: {}, available: true, updated: period.start }],
};
`);
  for (const name of ["iot", "iot.history", "iot.record"]) app.modules.add(new URL(`../../${name}/plugin.ts`, import.meta.url));
  app.modules.add(new URL("../../../module/cron/plugin.ts", import.meta.url)); // from the module store
  app.modules.add(new URL(`file://${dir}/plugin.ts`), "fake.adapter");
  await app.init();
  const provider = await save(app, { name: "First", adapter: "fake", config: { url: "http://first.test/" } });
  return { app, provider, close: async () => { app.modules.unlink("iot.record"); app.modules.unlink("cron"); await app.db.close(); await fs.remove(dir, { recursive: true }); } };
}

test("measurement rows contain numeric datapoint/time/value only, replace repeated instants and retain millisecond precision", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "temperature", unit: "°C", record: true });
    await record(app, id, 21, start);
    await record(app, id, 22, start);
    await record(app, id, 23, start + 1);
    await record(app, id, null, start + 2);
    const result = await history(app, id, period);
    assertEquals(result.samples, [{ time: start, value: 22 }, { time: start + 1, value: 23 }, { time: start + 2, value: null }]);
    assertEquals((await app.db.columns("iot_number")).map((field) => field.Field), ["datapoint", "time", "value"]);
    await assertRejects(() => record(app, id, 1, NaN), Error, "time");
    await assertRejects(() => record(app, id, Infinity, start), Error, "datatype");
  } finally { await close(); }
});

test("numeric and discrete datapoints have different typed storage and immutable interpretations", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "switch", type: "state", mapping: { on: 1, off: 0 }, record: true });
    const point = await datapoint(app, id);
    const entity = { id: "switch", name: "Switch", state: "off", available: true, attributes: {} };
    assertEquals(value(point, entity), 0);
    assertEquals(value(point, { ...entity, state: false }), 0);
    assertEquals(value(point, { ...entity, state: "unknown" }), null);
    assertEquals(value(point, { ...entity, state: "on", unit: "unexpected" }), null);
    await record(app, id, 0, start);
    assertEquals(await app.db.one`SELECT value FROM iot_state WHERE datapoint = ${id} AND time = ${start}`, 0);
    await assertRejects(() => record(app, id, 0.5, start), Error, "datatype");
    await assertRejects(() => record(app, id, 128, start), Error, "datatype");
    // The same interpretation reuses the datapoint; editing by ID changes only its metadata.
    assertEquals(await configure(app, { provider, entity: "switch", type: "state", mapping: { off: 0, on: 1 }, name: "Renamed" }), id);
    assertEquals((await datapoint(app, id)).name, "Renamed");
    const gauge = await configure(app, { provider, entity: "gauge" });
    assertEquals(value(await datapoint(app, gauge), { ...entity, state: false }), null);
  } finally { await close(); }
});

test("late measurements do not rewrite latest state; stopping preserves archives and upstream selection is explicit", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "temperature", unit: "°C", record: true });
    await record(app, id, 4, start);
    await record(app, id, 2, start - 1);
    const current = Date.now() + 1;
    await record(app, id, 6, current);
    await record(app, id, 1, current - 1);
    const before = await datapoint(app, id);
    // Older observations remain in the archive without rewriting the current state.
    assertEquals(before.value, 6);
    assertEquals(before.time, current);
    await configure(app, { id, record: false });
    await assertRejects(() => record(app, id, 999, start + 10), Error, "Enable recording");
    assertEquals((await history(app, id, period)).samples, [{ time: start, value: 4 }]);
    assertEquals((await history(app, id, { ...period, source: "provider" })).samples, [{ time: start, value: 73 }]);
    await assertRejects(() => history(app, id, { ...period, limit: 0 }), Error, "positive");
    await assertRejects(() => history(app, id, { ...period, end: period.start }), Error, "precede");
    await assertRejects(() => history(app, id, { ...period, start: "bad" }), Error, "timezone");
  } finally { await close(); }
});

test("recording follows source observations, records gaps and removes listeners on module unlink", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "temperature", unit: "°C", record: true });
    const entity = { id: "temperature", name: "Temperature", unit: "°C", state: 5, attributes: {}, available: true, updated: new Date(start).toISOString() };
    let changes = 0;
    app.on("iot:change", () => { changes++; });
    await observed(app, provider, entity.id, entity, start);
    assertEquals(changes, 0);
    await reported(app, provider, entity.id, entity, null);
    await reported(app, provider, entity.id, { ...entity, available: false, updated: new Date(start + 1).toISOString() }, entity);
    assertEquals((await history(app, id, period)).samples, [{ time: start, value: 5 }, { time: start + 1, value: null }]);
    app.modules.unlink("iot.record");
    const count = await app.db.one`SELECT COUNT(*) FROM iot_number`;
    await reported(app, provider, entity.id, { ...entity, updated: new Date(start + 2).toISOString() }, entity);
    assertEquals(await app.db.one`SELECT COUNT(*) FROM iot_number`, count);
  } finally { await close(); }
});

test("recording tools enforce user access; stale detection writes one gap instead of periodic copies", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "temperature", unit: "°C", interval: 30, record: true });
    const tool = toTools({ "iot.record": api })[0], user = await testContext({ app, set: { app, user: { id: 7, superuser: true } } });
    await requestStorage.run(user, () => tool.execute({ datapoint: id, time: Date.now(), value: 2 }, user));
    await app.db.query`UPDATE iot_datapoint SET time = ${Date.now() - 120_000} WHERE id = ${id}`;
    await cron.stale.run(app);
    const count = await app.db.one`SELECT COUNT(*) FROM iot_number`;
    await cron.stale.run(app);
    assertEquals(await app.db.one`SELECT COUNT(*) FROM iot_number`, count);
    assertEquals((await datapoint(app, id)).value, null);
    const guest = await testContext({ app, set: { app } });
    await requestStorage.run(guest, () => assertRejects(() => tool.execute({ datapoint: id, time: start, value: 9 }, guest), Error, "Access denied"));
  } finally { await close(); }
});

test("unchanged values are stored once per expected interval", async () => {
  const { app, provider, close } = await fixture();
  try {
    const steady = await configure(app, { provider, entity: "steady", record: true });
    const beating = await configure(app, { provider, entity: "beating", interval: 10, record: true });
    for (const id of [steady, beating]) {
      const values: [number, number | null][] = [[0, 1], [1000, 1], [9000, 1], [11000, 1], [12000, 2], [13000, null], [14000, null], [15000, 2]];
      for (const [offset, value] of values) await record(app, id, value, start + offset);
    }
    const times = async (id: number) => (await history(app, id, period)).samples.map((sample) => sample.time - start);
    assertEquals(await times(steady), [0, 12000, 13000, 15000]);
    // The heartbeat keeps steady streams alive for gap and stale detection.
    assertEquals(await times(beating), [0, 11000, 12000, 13000, 15000]);
    assertEquals((await datapoint(app, steady)).time, start + 15000);
  } finally { await close(); }
});

test("bounded history aggregates gauges and counter differences before reducing output", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "meter", record: true });
    for (let i = 0; i < 100; i++) await record(app, id, i, start + i * 1000);
    const span = { ...period, end: new Date(start + 100_000).toISOString(), width: 10 };
    const result = await history(app, id, span);
    assertEquals(result.samples.length, 10);
    assertEquals(result.samples[0], { time: start, value: 4.5, min: 0, max: 9, count: 10, gap: true });
    const consumed = await history(app, id, { ...span, consumption: true });
    assertEquals(consumed.samples.reduce((sum, sample) => sum + (sample.value ?? 0), 0), 99);
    assertEquals(consumed.samples[1], { time: start + 10_000, value: 10, count: 10, gap: false });
    await record(app, id, 0, start + 50_000);
    const reset = await history(app, id, { ...period, end: new Date(start + 53_000).toISOString(), consumption: true });
    assertEquals(reset.samples[50].value, null);
    assertEquals(reset.samples[50].gap, true);
    assertEquals(reset.samples[51].value, 51);
    await assertRejects(() => history(app, id, { ...period, limit: 10 }), Error, "sample limit");
    const state = await configure(app, { provider, entity: "switch", type: "state", record: true });
    await record(app, state, 0, start); await record(app, state, 1, start + 1);
    assertEquals((await history(app, state, { ...period, width: 1 })).samples[0], { time: start, value: 1, count: 2, gap: true });
    await assertRejects(() => history(app, state, { ...period, consumption: true }), Error, "numeric counter");
  } finally { await close(); }
});

test("starting the recorder after a ready provider captures a snapshot without change rules", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "temperature", unit: "°C", record: true });
    app.modules.unlink("iot.record");
    const adapter = app.modules.linked("fake.adapter")!.plugin.iotProvider as Adapter;
    adapter.entities = async () => [{ id: "temperature", name: "Temperature", unit: "°C", state: 12, attributes: {}, available: true }];
    let changes = 0;
    app.on("iot:change", () => { changes++; });
    await app.modules.link("iot.record");
    for (let i = 0; i < 100 && (await datapoint(app, id)).value !== 12; i++) await new Promise((resolve) => setTimeout(resolve, 1));
    assertEquals((await datapoint(app, id)).value, 12);
    assertEquals(changes, 0);
  } finally { await close(); }
});

test("each reported press of a button is a measurement, even when it repeats", async () => {
  const { app, provider, close } = await fixture();
  try {
    // After the recorder's own snapshot at selection time, which a provider without entities records as a gap.
    const start = Date.now() + 1000;
    const period = {
      start: new Date(start).toISOString(), end: new Date(start + 60_000).toISOString(), source: "local" as const,
    };
    const mapping = { press: 1, double_press: 2 };
    const id = await configure(app, {
      provider, entity: "event.button", path: "event_type", type: "state", mapping, record: true,
    });
    const press = (at: number, event_type: string) =>
      ({ id: "event.button", name: "Button", state: new Date(at).toISOString(), attributes: { event_type }, available: true,
        updated: new Date(at).toISOString() });
    await reported(app, provider, "event.button", press(start, "press"), null);
    await reported(app, provider, "event.button", press(start + 10, "press"), press(start, "press"));
    await reported(app, provider, "event.button", press(start + 20, "double_press"), press(start + 10, "press"));
    // A snapshot of the same value learns nothing.
    await observed(app, provider, "event.button", press(start + 20, "double_press"), start + 30);
    assertEquals((await history(app, id, period)).samples,
      [{ time: start, value: 1 }, { time: start + 10, value: 1 }, { time: start + 20, value: 2 }]);
  } finally { await close(); }
});

test("change reports still skip leading and repeated nulls", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "sensor.flaky", unit: "W", record: true });
    const entity = (state: string, offset: number, unit = "W") => ({
      id: "sensor.flaky", name: "Flaky", state, unit, attributes: {},
      available: state !== "unavailable" && state !== "unknown",
      updated: new Date(start + offset).toISOString(),
    });
    await reported(app, provider, "sensor.flaky", entity("unavailable", 0), null);
    await reported(app, provider, "sensor.flaky", entity("100", 1000), entity("unavailable", 0));
    await reported(app, provider, "sensor.flaky", entity("unavailable", 2000), entity("100", 1000));
    await reported(app, provider, "sensor.flaky", entity("unknown", 3000), entity("unavailable", 2000));
    await reported(app, provider, "sensor.flaky", entity("5", 4000, "kW"), entity("unknown", 3000));
    await reported(app, provider, "sensor.flaky", entity("NaN", 5000), entity("5", 4000, "kW"));
    assertEquals((await history(app, id, period)).samples, [
      { time: start + 1000, value: 100 }, { time: start + 2000, value: null },
    ]);
  } finally { await close(); }
});

test("starting the recorder skips providers whose adapter is not linked without logging errors", async () => {
  const { app, provider, close } = await fixture();
  const original = console.error, errors: unknown[][] = [];
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    await configure(app, { provider, entity: "temperature", unit: "°C", record: true });
    app.modules.unlink("iot.record");
    app.modules.unlink("fake.adapter");
    await app.modules.link("iot.record");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assertEquals(errors, []);
  } finally { console.error = original; await close(); }
});

import { test } from "node:test";
import { App, fs, requestStorage, toTools } from "@qino/qino";
import { assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import {
  actions, call, command, commands, configure, entities, provider, providers, remove, removeCommand, run, save,
  reported, saveCommand, value, leaves, at, datapoint, adapter, differ,
} from "../mod.ts";
import { api } from "../plugin.ts";

async function fixture() {
  const dir = await fs.tempDir({ prefix: "qino-iot-test-" }), app = new App({ dir, db: "sqlite::memory:" });
  await fs.write(`${dir}/plugin.ts`, `
export const iotProvider = {
  name: "fake",
  schema: { type: "object", additionalProperties: false, properties: {
    url: { type: "string" }, token: { type: "string", writeOnly: true },
    accounts: { type: "array", items: { type: "object", properties: { token: { type: "string", writeOnly: true }, label: { type: "string" } } } },
    nested: { type: "object", properties: { password: { type: "string", writeOnly: true }, label: { type: "string" } } },
  } },
  entities: async (_app, id) => [{ id: "same", name: "Endpoint", state: id, attributes: {}, available: true }],
  actions: async () => [{ id: "set", name: "Set" }],
  call: async (_app, provider, action, input) => ({ provider, action, input }),
};
`);
  app.modules.add(new URL("../plugin.ts", import.meta.url));
  app.modules.add(new URL(`file://${dir}/plugin.ts`), "fake.adapter");
  await app.init();
  return { app, close: async () => { await app.db.close(); await fs.remove(dir, { recursive: true }); } };
}
const url = "https://first.test/";
const input = { name: "First", adapter: "fake", config: { url, token: "private", nested: { password: "nested-private", label: "Public" } } };

test("iot persists distinct provider instances and dispatches overlapping entity identities by numeric ID", async () => {
  const { app, close } = await fixture();
  try {
    assertEquals(adapter(app, "fake")?.name, "fake");
    assertEquals(adapter(app, "absent"), undefined);
    const first = await save(app, input);
    const second = await save(app, { ...input, name: "Second", config: { ...input.config, url: "https://second.test/" } });
    assertEquals([first, second], [1, 2]);
    assertEquals((await providers(app)).map((row) => [row.id, row.adapter, row.config.url]), [[1, "fake", url], [2, "fake", "https://second.test/"]]);
    assertEquals((await entities(app)).map((row) => [row.id, row.provider, row.state]), [["same", 1, 1], ["same", 2, 2]]);
    assertEquals((await actions(app, second))[0].provider, second);
    assertEquals(await call(app, second, "set", { data: { value: false } }), { provider: 2, action: "set", input: { data: { value: false } } });
    await save(app, { ...input, id: first, enabled: false });
    await assertRejects(() => entities(app, first), Error, "disabled");
    await save(app, { ...input, id: first, enabled: true });
    // An unlinked or failing provider is left out of the combined list.
    await app.db.query`UPDATE iot_provider SET adapter = ${"unlinked"} WHERE id = ${first}`;
    assertEquals((await entities(app)).map((row) => row.provider), [2]);
    await assertRejects(() => entities(app, first), Error, "not linked");
    await remove(app, second);
    await assertRejects(() => provider(app, second), Error, "not found");
  } finally { await close(); }
});

test("IoT provider configuration validates before writes, retains blank nested secrets and never includes credentials in events", async () => {
  const { app, close } = await fixture();
  try {
    const events: unknown[] = [];
    app.on("iot:provider", (event) => { events.push(event); });
    const id = await save(app, input);
    await save(app, { ...input, id, config: { token: "", nested: { password: "", label: "Changed" } } });
    assertEquals((await provider(app, id)).config, { url, token: "private", nested: { password: "nested-private", label: "Changed" } });
    assertEquals(JSON.stringify(events).includes("private"), false);
    await assertRejects(() => save(app, { ...input, id, config: { unknown: true } }), Error, "configuration");
    assertEquals((await provider(app, id)).config.nested, { password: "nested-private", label: "Changed" });
    await assertRejects(() => save(app, { ...input, adapter: "absent" }), Error, "not linked");
  } finally { await close(); }
});

test("iot tools redact credentials, enforce superuser access and dispatch validated provider IDs", async () => {
  const { app, close } = await fixture();
  try {
    const id = await save(app, { ...input, config: { ...input.config, accounts: [{ token: "array-private", label: "Public account" }] } }), tools = toTools({ iot: api });
    const list = tools.find((tool) => tool.name === "iot_providers_get")!;
    const action = tools.find((tool) => tool.name === "iot_provider_action_post")!;
    const put = tools.find((tool) => tool.name === "iot_datapoint_put")!;
    const point = await configure(app, { provider: id, entity: "same", unit: "°C" });
    const ctx = await testContext({ app, set: { user: { id: 7, superuser: true } } });
    await requestStorage.run(ctx, async () => {
      const rows = await list.execute({}, ctx) as { config: unknown }[];
      assertEquals(rows[0].config, { url, nested: { label: "Public" }, accounts: [{ label: "Public account" }] });
      // Only name, interval and recording are editable; the interpretation is fixed.
      await assertRejects(() => put.execute({ datapoint: point, unit: "K" }, ctx), Error, "Validation failed");
      assertEquals(await put.execute({ datapoint: point, name: "Renamed" }, ctx), { id: point });
      assertEquals(await action.execute({ provider: id, action: "set", data: { value: false } }, ctx), { provider: id, action: "set", input: { data: { value: false }, entities: undefined } });
      await assertRejects(() => action.execute({ provider: id, action: "set", entities: "bad" }, ctx), Error, "Validation failed");
    });
    for (const user of [null, { id: 8 }]) {
      const other = await testContext({ app, set: { user } });
      await requestStorage.run(other, () => assertRejects(() => list.execute({}, other), Error, "Access denied"));
    }
  } finally { await close(); }
});

test("IoT observations and cleanup remain isolated between Apps", async () => {
  const one = await fixture(), two = await fixture(), controller = new AbortController();
  try {
    const seen: unknown[] = [], other: unknown[] = [];
    one.app.on("iot:change", (event) => { seen.push(event); }, { signal: controller.signal });
    two.app.on("iot:change", (event) => { other.push(event); });
    const entity = { id: "same", name: "Endpoint", state: false, attributes: {}, available: true };
    await reported(one.app, 1, "same", entity, null);
    controller.abort();
    await reported(one.app, 1, "same", null, entity);
    assertEquals(seen.length, 1);
    assertEquals(other.length, 0);
    assertEquals(await providers(two.app), []);
  } finally { await one.close(); await two.close(); }
});

test("iot stores commands as named action calls and runs them with run-time data", async () => {
  const { app, close } = await fixture();
  try {
    const provider = await save(app, input);
    const id = await saveCommand(app, { provider, name: "Lamp", action: "set", targets: ["same"], data: { level: 1 } });
    assertEquals(await command(app, id),
      { id, provider, name: "Lamp", action: "set", targets: ["same"], data: { level: 1 }, parameter: "" });
    assertEquals(await run(app, id, { data: { level: 5, fade: true } }),
      { provider, action: "set", input: { entities: ["same"], data: { level: 5, fade: true } } });
    await assertRejects(() => run(app, id, { value: 3 }), Error, "no value");
    // The value fills the parameter path, creating objects on the way; stored siblings stay.
    await saveCommand(app, { id, data: { message: "brightness", data: { keep: 1 } }, parameter: "data.command" });
    assertEquals(await run(app, id, { value: 153 }), { provider, action: "set",
      input: { entities: ["same"], data: { message: "brightness", data: { keep: 1, command: 153 } } } });
    await saveCommand(app, { id, data: { level: 1 }, parameter: "" });
    await saveCommand(app, { id, targets: [] });
    assertEquals(await run(app, id), { provider, action: "set", input: { data: { level: 1 } } });
    for (const bad of [{ provider, name: "", action: "set" }, { provider, name: "X", action: "set", targets: "same" },
      { provider, name: "X", action: "set", data: [] }, { provider: 99, name: "X", action: "set" },
      { provider, name: "X", action: "set", parameter: "data.__proto__" }, { provider, name: "X", action: "set", parameter: "a..b" }])
      await assertRejects(() => saveCommand(app, bad as never));
    await assertRejects(() => remove(app, provider), Error, "commands");
    await removeCommand(app, id);
    assertEquals(await commands(app), []);
    await remove(app, provider);
  } finally { await close(); }
});

test("iot addresses every value of an entity by path and reports input and change apart", async () => {
  const { app, close } = await fixture();
  try {
    const entity = {
      id: "light.kitchen", name: "Kitchen", state: "on", available: true, unit: "%",
      attributes: { brightness: 120, ENERGY: { Power: 12 }, colors: [1, 2] },
    };
    assertEquals(leaves(entity), [["", "on"], ["brightness", 120], ["ENERGY/Power", 12], ["colors", [1, 2]]]);
    assertEquals([differ(entity, entity), differ({ ...entity, available: false }, entity), differ(null, entity)],
      [[], [""], ["", "brightness", "ENERGY/Power", "colors"]]);
    assertEquals([at(entity, ""), at(entity, "ENERGY/Power"), at(entity, "missing/x")], ["on", 12, undefined]);
    const provider = await save(app, input);
    // A path is part of the source; the entity's unit describes only its state.
    const id = await configure(app, { provider, entity: entity.id, path: "ENERGY/Power", unit: "W", record: true });
    const point = await datapoint(app, id);
    assertEquals([point.path, point.name, value(point, entity)], ["ENERGY/Power", "light.kitchen/ENERGY/Power", 12]);
    assertEquals(await configure(app, { provider, entity: entity.id, path: "ENERGY/Power", unit: "W" }), id);
    await assertRejects(() => configure(app, { provider, entity: entity.id, path: "a//b" }), Error, "Invalid");
    await assertRejects(() => configure(app, { provider, entity: entity.id, type: "state", mapping: null as never }), Error, "Invalid");
    const inputs: unknown[] = [], changes: { changed: string[] }[] = [];
    app.on("iot:input", (event) => { inputs.push(event); });
    app.on("iot:change", (event) => { changes.push(event); });
    await reported(app, provider, entity.id, entity, entity);
    await reported(app, provider, entity.id, { ...entity, attributes: { ...entity.attributes, brightness: 80 } }, entity);
    assertEquals([inputs.length, changes.map((event) => event.changed)], [2, [["brightness"]]]);
  } finally { await close(); }
});

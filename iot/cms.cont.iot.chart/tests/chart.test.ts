import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { assertEquals, assertStringIncludes, fakeT, testContext } from "@qino/qino/tests";
import { configure, save } from "@qino/qino/iot";
import { record } from "@qino/qino/iot.record";

import { chart } from "../chart.ts";
import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

async function fixture() {
  const dir = await fs.tempDir({ prefix: "qino-iot-chart-test-" }), app = new App({ dir, db: "sqlite::memory:" });
  await fs.write(`${dir}/plugin.ts`, `export const iotProvider = {
    name: "fake", entities: async () => [], actions: async () => [], call: async () => null,
  };`);
  for (const name of ["iot", "iot.history", "iot.record"]) app.modules.add(new URL(`../../${name}/plugin.ts`, import.meta.url));
  app.modules.add(new URL("../../../module/cron/plugin.ts", import.meta.url)); // from the module store
  app.modules.add(new URL(`file://${dir}/plugin.ts`), "fake.adapter");
  await app.init(); app.t = fakeT;
  const provider = await save(app, { name: "House", adapter: "fake" });
  return { app, provider, close: async () => { app.modules.unlink("iot.record"); app.modules.unlink("cron"); await app.db.close(); await fs.remove(dir, { recursive: true }); } };
}

const start = Date.parse("2026-01-01T00:00:00Z");

test("iot chart SVG uses elapsed time, interrupts paths and escapes units", () => {
  const output = String(chart([{ time: start, value: 1 }, { time: start + 60_000, value: 2 }, { time: start + 120_000, value: null }, { time: start + 540_000, value: 4 }], { start, end: start + 600_000, unit: '<script>attack()</script>' }));
  assertStringIncludes(output, "M60.0,220.0L130.0,153.3M690.0,20.0");
  assertStringIncludes(output, "&lt;script&gt;attack()&lt;/script&gt;");
  assertEquals(output.includes("<script>"), false);
  assertEquals(chart([{ time: start, value: null }], { start, end: start + 600_000 }), undefined);
  // Y-axis scaling includes point.value even when min/max are smaller.
  const scaled = String(chart([
    { time: start, value: 2, min: 1, max: 1 },
    { time: start + 300_000, value: 20, min: 2, max: 2 },
  ], { start, end: start + 600_000, unit: "kWh" }));
  assertStringIncludes(scaled, ">20</text>");
  assertStringIncludes(scaled, "L410.0,20.0");
});

test("iot chart CMS uses numeric datapoints and bounded history; page access governs visibility", async () => {
  const { app, provider, close } = await fixture();
  try {
    const id = await configure(app, { provider, entity: "meter", unit: "kWh", record: true });
    await record(app, id, 10, start); await record(app, id, 12, start + 60_000);
    const node = { app, settings: { datapoint: () => id, source: () => "local", consumption: () => true, maxGap: () => 180, hours: () => 24 } } as unknown as Node;
    const guest = await testContext({ app, set: { app } });
    await requestStorage.run(guest, async () => {
      const output = String(await cms.node.parts.plot(node, { vars: { start: new Date(start).toISOString(), end: new Date(start + 600_000).toISOString() } }));
      assertStringIncludes(output, "Counter consumption per chart interval");
      assertEquals(/<td>2\s/.test(output), true);
      assertStringIncludes(output, "<u2-time");
      assertStringIncludes(String(await cms.node.parts.plot(node, { vars: { start: "bad", end: "bad" } })), "timezone");
    });
  } finally { await close(); }
});

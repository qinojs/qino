import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { geoip } from "@qino/qino/locale.geoip";
import { assertEquals } from "@qino/qino/tests";

import { init } from "../plugin.ts";

async function app_() {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../../module/store.json")).add("cron").add("locale.geoip");
  await app.init();
  return app;
}

test("locale.geoip.server: another app asks by block, waits briefly and remembers", async () => {
  await using server = await app_();
  await using app = await app_();
  const dir = `${server.dir}cache/locale.geoip/rir/`; // not dbip: the tables are shared by the process
  await fs.mkdir(dir);
  const lines = "ripencc|CH|ipv4|2.0.0.0|512|20000101|allocated|x\nripencc|AT|ipv6|2a02::|32|20000101|assigned|x\n";
  for (const name of ["afrinic", "apnic", "arin", "lacnic", "ripencc"]) {
    await fs.write(`${dir}${name}.txt.gz`, await new Response(new Blob([name === "ripencc" ? lines : ""]).stream().pipeThrough(new CompressionStream("gzip"))).bytes());
  }
  await server.settings["locale.geoip"].source("rir");
  await app.settings["locale.geoip"].server("http://ops.test");
  await app.settings["locale.geoip"].source("server");
  using abort = { controller: new AbortController(), [Symbol.dispose]() { this.controller.abort(); } };
  init(server, abort.controller);

  const asked: string[][] = [];
  let delay = 0;
  const { fetch } = globalThis;
  const { error } = console;
  const errors: unknown[] = [];
  console.error = (...args: unknown[]) => void errors.push(args);
  globalThis.fetch = (async (url: string, options: RequestInit) => {
    asked.push(JSON.parse(String(options.body)));
    await new Promise((r) => setTimeout(r, delay));
    return server.fetch(new Request(url, options));
  }) as typeof fetch;
  try {
    for (let i = 0; i < 100 && !await geoip.size(server); i++) await new Promise((r) => setTimeout(r, 10));
    const country = await geoip.lookup(app, ["2.0.1.7", "2.0.1.9", "::ffff:2.0.0.1", "2a02:0:5:6::1", "9.9.9.9", "nonsense"]);
    assertEquals(asked, [["2.0.1.0", "2.0.0.0", "2a02:0:5::", "9.9.9.0"]]); // shortened, each block once
    assertEquals(["2.0.1.7", "2.0.0.1", "2a02:0:5:6::1", "9.9.9.9", "nonsense"].map(country), ["CH", "CH", "AT", undefined, undefined]);
    assertEquals(await geoip.country(app, "2.0.1.200"), "CH");
    assertEquals(await geoip.country(app, "9.9.9.1"), undefined);
    assertEquals(asked.length, 1); // unknown is remembered too
    assertEquals(await geoip.size(app), undefined);

    await geoip.update(app); // forgets
    delay = 200;
    const start = performance.now();
    assertEquals(await geoip.country(app, "2.0.1.7"), undefined);
    assertEquals(performance.now() - start < 180, true);
    await new Promise((r) => setTimeout(r, 300));
    assertEquals(await geoip.country(app, "2.0.1.7"), "CH"); // the late answer
    assertEquals(asked.length, 2);
    assertEquals(errors, []);

    // the server is away: unknown, reported once, asked again
    globalThis.fetch = (() => (asked.push([]), Promise.reject(new Error("away")))) as typeof fetch;
    assertEquals(await geoip.country(app, "2.0.0.1"), undefined);
    assertEquals(await geoip.country(app, "2.0.0.1"), undefined);
    assertEquals([asked.length, errors.length], [4, 1]);
  } finally {
    globalThis.fetch = fetch;
    console.error = error;
  }

  const status = async (body?: string) => (await server.fetch(new Request("http://ops.test/locale.geoip.server", { method: body ? "POST" : "GET", body }))).status;
  assertEquals([await status(), await status("{}"), await status("[]")], [400, 400, 200]);
  await server.settings["locale.geoip"].source("server"); // no table of its own: not "unknown"
  assertEquals(await status("[]"), 503);
});

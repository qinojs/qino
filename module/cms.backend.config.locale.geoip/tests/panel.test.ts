import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import nodeApi from "../nodeApi.ts";
import { backendDashboardWidget, cms as panel } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

async function app_() {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms").add("cron").add("locale.geoip");
  await app.init();
  return app;
}

const call = (app: App, vars: Record<string, unknown>) =>
  nodeApi({ app } as unknown as Node, vars);

test("backend.locale.geoip: the source is switched from here", async () => {
  await using app = await app_();
  assertEquals(String(await app.settings["locale.geoip"].source), "dbip");
  assertEquals(await call(app, { source: "rir" }), { source: "rir" });
  assertEquals(String(await app.settings["locale.geoip"].source), "rir");

  assertEquals(await call(app, { server: " http://ops.test/ " }), { server: "http://ops.test/" });
  assertEquals(String(await app.settings["locale.geoip"].server), "http://ops.test/");
  assertEquals(await call(app, { source: "other" }), false); // not a source
  assertEquals(await call(app, { nonsense: 1 }), false);
  assertEquals(String(await app.settings["locale.geoip"].source), "rir");
});

test("backend.locale.geoip: the panel shows source, state and the own address", async () => {
  await using app = await app_();
  // a fetched file, so opening the panel does not reach outside
  const dir = `${app.dir}cache/locale.geoip/dbip/`;
  await fs.mkdir(dir);
  await fs.write(dir + "dbip.csv.gz", await new Response(new Blob(["1.0.0.0,1.0.0.255,AU\n"]).stream().pipeThrough(new CompressionStream("gzip"))).bytes());
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  ctx.sess = await app.sessions.load();
  await requestStorage.run(ctx, async () => {
    const html = String(await panel.node.render({ app } as unknown as Node, { ctx }));
    assertEquals(html.includes("[object Promise]"), false);
    assertStringIncludes(html, "<option value=dbip selected>DB-IP Lite");
    assertStringIncludes(html, "db-ip.com");
    assertStringIncludes(html, "last ");
    assertStringIncludes(html, "Loading…"); // the render started the load
    assertStringIncludes(html, "<form class=-test>");

    // with a server: its address instead of the table's state
    await app.settings["locale.geoip"].server("http://127.0.0.1:1/");
    await app.settings["locale.geoip"].source("server");
    const remote = String(await panel.node.render({ app } as unknown as Node, { ctx }));
    assertStringIncludes(remote, 'value="http://127.0.0.1:1/"');
    assertEquals(remote.includes("class=-now"), false);
    assertStringIncludes(String(await backendDashboardWidget(app)), "http://127.0.0.1:1/");
    await app.settings["locale.geoip"].source("dbip");
  });

  // the test field: a code once loaded, null for what no range knows
  let res;
  for (let i = 0; i < 100 && !(res as { country?: string })?.country; i++) {
    res = await new Promise((r) => setTimeout(r, 10)).then(() => call(app, { ip: " 1.0.0.1 " }));
  }
  assertEquals(res, { country: "AU" });
  assertEquals(await call(app, { ip: "127.0.0.1" }), { country: null });
  await requestStorage.run(ctx, async () => {
    assertStringIncludes(String(await panel.node.render({ app } as unknown as Node, { ctx })), "Loaded: 0k IPv4, 0k IPv6 ranges");
  });
});

test("backend.locale.geoip: uninstall removes its page, the parent's with sub-pages stays", async () => {
  await using app = await app_();
  await app.stores.add(import.meta.resolve("../../store.json")).install("cms.backend.config.locale.geoip");
  const cm = cms(app);
  const page = await (await cm.nodeByModule("cms.backend.config.locale.geoip"))!.page();
  await backend.uninstall(app, "cms.backend.config.locale");
  assertEquals(!!await cm.nodeByModule("cms.backend.config.locale"), true); // has a sub-page
  await app.modules.uninstall("cms.backend.config.locale.geoip");
  assertEquals(await app.db.one`SELECT count(*) FROM page WHERE id = ${page.id}`, 0);
});

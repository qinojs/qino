import { test } from "node:test";
import { App, fs, getCtx, runAs } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { assert, assertStringIncludes } from "@qino/qino/tests";

import { backendDashboardWidget, cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("cms.backend.cms.module: modules nodes name but nothing renders are listed and marked", async () => {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.cont.text").add("cms.cont.section").add("cms.backend.cms.module");
  await app.init();
  try {
    await app.settings.core.url("https://example.test/");
    await app.db.table("usr").insert({ id: 7, username: "ann@example.test", active: true, superuser: true });
    await app.db.table("page").insert({ id: 901, basis: 0, type: "c", module: "cms.cont.gone2" });
    const node = { app, cms: cmsOf(app) } as unknown as Node;
    const render = (vars = {}) => runAs(app, 7, "test", () => cms.node.render(node, { ctx: getCtx(), vars })).then(String);

    const overview = await render();
    assertStringIncludes(overview, "cms.cont.gone2</a> <small>missing</small>");
    assertStringIncludes(overview, "<u2-ico icon=warning");
    assert(!overview.includes("cms.cont.text</a> <small>"), "a module that renders is not marked");
    assert(!overview.includes("cms.cont.section</a> <small>"), "a module that renders through its template is not marked");
    assert(overview.indexOf("cms.cont.gone2") < overview.indexOf("cms.cont.text"), "missing ones come first");
    assert(/<b>\d+<\/b> not available/.test(String(await backendDashboardWidget(app))));
    assertStringIncludes(await render({ mod: "cms.cont.gone2" }), "<small>missing</small>");
    assertStringIncludes(await render({ mod: "cms.cont.unused9" }), "not found.");

    await app.settings.core.langs("en, de");
    const german = await app.t.with({ lang: "de" }, () => render({ mod: "cms.backend.cms.module" }));
    assertStringIncludes(german, "<th>Standardzugriff");
    assertStringIncludes(german, "-access-3\" aria-hidden=true>⬤</span> Admin"); // what the superuser may do
    assertStringIncludes(german, "-access-1\" aria-hidden=true>⬤</span> (lesen)"); // what the module sets itself
    assertStringIncludes(await render({ mod: "cms.cont.text" }), "-access-3\" aria-hidden=true>⬤</span> (insertable)"); // it sets nothing
  } finally {
    await app.db.close();
  }
});

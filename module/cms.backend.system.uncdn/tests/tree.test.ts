import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { cms as tree } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes, testContext } from "@qino/qino/tests";
import { cms, install } from "../plugin.ts";

test("UnCDN lists one level at a time and refreshes totals after deletion", async () => {
  const dir = await fs.tempDir() + "/", app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.backend.system.uncdn");
  await app.init();
  try {
    const ctx = await testContext({ app, userId: 1, set: { app } });
    ctx.initSettings();
    await requestStorage.run(ctx, async () => {
      await install({ app });
      const node = (await tree(app).nodeByModule("cms.backend.system.uncdn"))!;
      const cache = app.modules.get("uncdn")!.cache;
      await fs.mkdir(cache + "host/lib");
      await fs.write(cache + "host/lib/a&b.js", "abc");
      const page = (await cms.node.render(node)).html;
      assertStringIncludes(page, '<u2-tree aria-label="Cached files"><u2-tree aria-expanded="false" data-path="host/"');
      assertStringIncludes(page, "<u2-bytes>3</u2-bytes>");
      assertEquals(page.includes("lib/"), false);
      const children = async (path: string) => (await cms.node.api(node, { path })).html;
      assertStringIncludes(await children("host/"), 'aria-expanded="false" data-path="host/lib/"');
      assertStringIncludes(await children("host/lib/"), "a&amp;b.js");
      assertEquals(await children("../"), "");
      const updated = await cms.node.render(node, { vars: { delete: "host/lib/a&b.js" } });
      assertStringIncludes(updated.html, "<u2-bytes>0</u2-bytes>");
      assertEquals(await children("host/lib/"), "");
    });
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

import type { Ctx } from "@qino/qino";

test("cms.backend.superuser.security.suspects lists suspicious IPs and releases them", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("security");
  await app.init();
  try {
    await app.db.table("log_ip").insert({ ip: "6.6.6.6" });
    const ctx = { app, req: { clientIp: "6.6.6.6" } } as unknown as Ctx;
    await app.fire("suspicious", { ctx, weight: 60, reason: "test <probe>" });
    await app.fire("suspicious", { ctx, weight: 2, reason: "second" });

    app.t = ((strings: TemplateStringsArray) => Promise.resolve(strings.join(""))) as App["t"];
    const page = { access: () => Promise.resolve(3), url: () => Promise.resolve("/backend/log?cmspid=9") };
    const node = { app, cms: { nodeByModule: () => Promise.resolve({ page: () => Promise.resolve(page) }) } } as never;
    const opts = { ctx: { req: { url: new URL("https://qino.test/"), clientIp: "6.6.6.6" } } } as never;
    const out = String(await cms.node.parts.recent(node, opts)) + String(await cms.node.parts.suspects(node, opts));
    assertStringIncludes(out, `<a href="/backend/log?cmspid=9&amp;search=ip%3A6.6.6.6"><code style="color:${backend.uniqueColor("6.6.6.6")}">6.6.6.6</code></a>`);
    assertStringIncludes(out, `</a> <small class=u2-badge>my IP</small>`); // the own ip is badged in both tables
    assertStringIncludes(out, ">blocked</span>");
    assertStringIncludes(out, "test &lt;probe&gt;");
    assertEquals(out.indexOf("second") < out.indexOf("test &lt;probe"), true);

    const panel = String(await cms.node.render(node, opts));
    assertStringIncludes(panel, `<settings-editor source="/api/core/settings/security">`);
    assertEquals(panel.match(/class=u2-card/g)?.length, 3);

    const res = await cms.node.api(node, { release: "6.6.6.6" }) as { ok: boolean };
    assertEquals(res.ok, true);
    assertStringIncludes(String(await cms.node.parts.suspects(node, opts)), "No suspicious IPs.");
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM score_log_ip_suspicious`), 0);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

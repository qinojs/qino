import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { runSiteAudit } from "../audit.ts";
import manifest from "../manifest.json" with { type: "json" };
import { cms } from "../plugin.ts";
import { render } from "../render.ts";

test("cms.backend.cms.seo.audit: metadata and plugin hooks are wired", () => {
  assertEquals(manifest.name, "cms.backend.cms.seo.audit");
  assertEquals(manifest.dependencies, ["seo", "cms.seo", "cms.backend.cms.seo"]);
  assertEquals(typeof cms.node.render, "function");
});

test("cms.backend.cms.seo.audit: detects duplicate titles, missing descriptions and renders report", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("seo").add("cms.seo");
  await app.init();
  try {
    const root = await cmsOf(app).node(1);
    const p1 = await root.createChild({ access: 1, searchable: true });
    await p1.title("en", "Same Title Here");

    const p2 = await root.createChild({ access: 1, searchable: true });
    await p2.title("en", "Same Title Here");

    await app.settings.core.url("https://www.example.com/");
    let reportHtml = "";
    app.on("render", async ({ ctx }) => {
      if (ctx.req.appPath !== "run-audit") return;
      const report = await runSiteAudit(app, "https://qino.test/site/", "en");
      assertEquals(report.pagesChecked >= 2, true);
      assertEquals(report.pageIssues.some((p) => p.issues.some((i) => i.code === "duplicate_title")), true);
      assertEquals(report.pageIssues.some((p) => p.issues.some((i) => i.code === "missing_description")), true);
      reportHtml = String(await render(root, { ctx }));
      ctx.res.html.content = reportHtml;
    });

    await app.fetch(new Request("https://qino.test/site/run-audit"));
    assertStringIncludes(reportHtml, "class=CmsSeoAudit");
    assertStringIncludes(reportHtml, "Duplicate title");
    assertStringIncludes(reportHtml, "Missing description");
    assertStringIncludes(reportHtml, "https://pagespeed.web.dev/analysis?url=https%3A%2F%2Fwww.example.com%2F");
    assertStringIncludes(reportHtml, "https://app.sistrix.com/en/visibility-index/example.com");
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

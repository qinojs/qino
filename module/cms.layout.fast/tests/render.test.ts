// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { html } from "@qino/qino";
import { assertEquals, testContext } from "@qino/qino/tests";

import { cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const { name } = manifest;

test("cms.layout.fast: metadata is minimal and zero-external-asset", () => {
  assertEquals(name, "cms.layout.fast");
  assertEquals("css" in cms.node, false);
  assertEquals("js" in cms.node, false);
});

test("cms.layout.fast: renders inline CSS, zero external styles/scripts, and wraps main/nav/foot", async () => {
  const ctx = await testContext();

  const layoutPage = {
    cont: (slot: string) => Promise.resolve({
      html: () => Promise.resolve(html.raw(slot === "nav" ? "<nav><ul><li><a href=/>Home</a></li></ul></nav>" : "<p>Footer</p>")),
    }),
  };

  const node = {
    app: ctx.app,
    module: { name },
    cms: { layoutPage: () => Promise.resolve(layoutPage) },
    cont: (slot: string) => Promise.resolve({
      html: () => Promise.resolve(html.raw(slot === "main" ? "<h1>Fast</h1>" : "")),
    }),
  };

  const out = String(await cms.node.render(node as any, { ctx }));
  assertEquals(out.includes("<h1>Fast</h1>"), true);
  assertEquals(out.includes("<nav><ul>"), true);
  assertEquals(out.includes("<p>Footer</p>"), true);
  assertEquals(ctx.res.html.styles.size, 0);
  assertEquals(ctx.res.html.scripts.size, 0);
  assertEquals(ctx.res.html.inlineStyles.size, 1);
  assertEquals(ctx.res.html.importMap.size, 0);
});

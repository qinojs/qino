import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { syncSearchConsole } from "@qino/qino/seo";

import manifest from "../manifest.json" with { type: "json" };
import { cms } from "../plugin.ts";
import { renderView } from "../render.ts";

test("cms.backend.cms.tree.search_console: metadata and plugin hooks are wired", () => {
  assertEquals(manifest.name, "cms.backend.cms.tree.search_console");
  assertEquals(manifest.dependencies, ["seo", "cms.backend.cms.tree"]);
  assertEquals(typeof cms.node.render, "function");
  assertEquals(typeof cms.node.parts.list, "function");
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.cms.tree.search_console: renders empty state and synced summary", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("seo").add("cms.backend.cms.tree.search_console");
  await app.init();
  try {
    const node = await cmsOf(app).nodeByModule("cms.backend.cms.tree.search_console");
    assertEquals(!!node, true);
    let empty = "", synced = "";
    app.on("render", async ({ ctx }) => {
      if (ctx.req.appPath === "check-empty") {
        empty = String(await renderView(node!, { ctx }));
        ctx.res.html.content = empty;
      }
      if (ctx.req.appPath === "check-synced") {
        synced = String(await renderView(node!, { ctx }));
        ctx.res.html.content = synced;
      }
    });

    await app.fetch(new Request("https://qino.test/site/check-empty"));
    assertStringIncludes(empty, "Google Search Console is not connected yet.");

    await app.settings.seo.gsc.property("https://qino.test/");
    await syncSearchConsole(app, {
      bearer: "fake-token",
      property: "https://qino.test/",
      days: 28,
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/sitemaps")) return new Response(JSON.stringify({ sitemap: [] }));
        const body = JSON.parse(String(init?.body ?? "{}")) as { dimensions?: string[] };
        const dims = (body.dimensions ?? []).join(",");
        if (dims === "page") return new Response(JSON.stringify({ rows: [{ keys: ["https://qino.test/site/"], clicks: 42, impressions: 300, ctr: 0.14, position: 3.1 }] }));
        if (dims === "page,query") return new Response(JSON.stringify({ rows: [{ keys: ["https://qino.test/site/", "qino cms"], clicks: 15, impressions: 100, ctr: 0.15, position: 2.5 }] }));
        if (dims === "date") return new Response(JSON.stringify({ rows: [{ keys: ["2026-12-15"], clicks: 20, impressions: 150 }, { keys: ["2026-12-16"], clicks: 22, impressions: 150 }] }));
        if (dims === "device") return new Response(JSON.stringify({ rows: [{ keys: ["DESKTOP"], clicks: 30, impressions: 200 }] }));
        if (dims === "country") return new Response(JSON.stringify({ rows: [{ keys: ["che"], clicks: 42, impressions: 300 }] }));
        return new Response(JSON.stringify({ rows: [] }));
      }) as typeof fetch,
    });

    await app.fetch(new Request("https://qino.test/site/check-synced"));
    assertStringIncludes(synced, "class=CmsGsc");
    assertStringIncludes(synced, "42");
    assertStringIncludes(synced, "qino cms");
    assertStringIncludes(synced, "desktop: 30");
    assertStringIncludes(synced, "CHE: 42");
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

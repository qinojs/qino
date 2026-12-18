import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { BING_KEY_HOST, pageStats, rankingSummary, syncBingWebmaster, syncSearchConsole } from "@qino/qino/seo";

import manifest from "../manifest.json" with { type: "json" };
import { cms } from "../plugin.ts";
import { renderView } from "../render.ts";

test("cms.backend.cms.tree.seo_ranking: metadata and plugin hooks are wired", () => {
  assertEquals(manifest.name, "cms.backend.cms.tree.seo_ranking");
  assertEquals(manifest.dependencies, ["seo", "cms.backend.cms.tree"]);
  assertEquals(typeof cms.node.render, "function");
  assertEquals(typeof cms.node.parts.list, "function");
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.cms.tree.seo_ranking: combines Google + Bing and filters by source", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("seo").add("cms.backend.cms.tree.seo_ranking");
  await app.init();
  try {
    const node = await cmsOf(app).nodeByModule("cms.backend.cms.tree.seo_ranking");
    assertEquals(!!node, true);
    let empty = "", allOut = "", googleOut = "", bingOut = "";
    app.on("render", async ({ ctx }) => {
      if (ctx.req.appPath === "check-empty") empty = ctx.res.html.content = String(await renderView(node!, { ctx }));
      if (ctx.req.appPath === "check-all") allOut = ctx.res.html.content = String(await renderView(node!, { ctx }));
      if (ctx.req.appPath === "check-google") googleOut = ctx.res.html.content = String(await renderView(node!, { ctx, vars: { source: "google" } }));
      if (ctx.req.appPath === "check-bing") bingOut = ctx.res.html.content = String(await renderView(node!, { ctx, vars: { source: "bing" } }));
    });

    await app.fetch(new Request("https://qino.test/site/check-empty"));
    assertStringIncludes(empty, "No search engine connected yet");

    // Sync Google
    await app.settings.seo.gsc.property("https://qino.test/");
    await syncSearchConsole(app, {
      bearer: "fake-token",
      property: "https://qino.test/",
      days: 28,
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        if (String(url).endsWith("/sitemaps")) return new Response(JSON.stringify({ sitemap: [] }));
        const dims = ((JSON.parse(String(init?.body ?? "{}")) as { dimensions?: string[] }).dimensions ?? []).join(",");
        if (dims === "page") return new Response(JSON.stringify({ rows: [{ keys: ["https://qino.test/site/"], clicks: 40, impressions: 300, ctr: 0.13, position: 3.0 }] }));
        if (dims === "page,query") return new Response(JSON.stringify({ rows: [{ keys: ["https://qino.test/site/", "google keyword"], clicks: 15, impressions: 100, ctr: 0.15, position: 2.5 }] }));
        if (dims === "date") return new Response(JSON.stringify({ rows: [{ keys: ["2026-12-15"], clicks: 20, impressions: 150 }, { keys: ["2026-12-16"], clicks: 20, impressions: 150 }] }));
        if (dims === "device") return new Response(JSON.stringify({ rows: [{ keys: ["DESKTOP"], clicks: 30, impressions: 200 }] }));
        if (dims === "country") return new Response(JSON.stringify({ rows: [{ keys: ["che"], clicks: 40, impressions: 300 }] }));
        return new Response(JSON.stringify({ rows: [] }));
      }) as typeof fetch,
    });

    // Sync Bing
    await app.settings.core.keys[BING_KEY_HOST]("bing-key-123");
    await app.settings.seo.bing.siteUrl("https://qino.test/");
    await syncBingWebmaster(app, {
      apiKey: "bing-key-123",
      siteUrl: "https://qino.test/",
      fetcher: (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes("GetPageStats")) return new Response(JSON.stringify({ d: [{ Url: "https://qino.test/site/", Clicks: 10, Impressions: 100, AvgImpressionPosition: 5.0 }] }));
        if (u.includes("GetQueryStats")) return new Response(JSON.stringify({ d: [{ Query: "bing keyword", Clicks: 6, Impressions: 60, AvgImpressionPosition: 4.0 }] }));
        if (u.includes("GetPageQueryStats")) return new Response(JSON.stringify({ d: [{ Query: "bing keyword", Clicks: 6, Impressions: 60, AvgImpressionPosition: 4.0 }] }));
        if (u.includes("GetRankAndTrafficStats")) return new Response(JSON.stringify({ d: [{ Date: "/Date(1797292800000)/", Clicks: 10, Impressions: 100 }] }));
        if (u.includes("GetFeeds")) return new Response(JSON.stringify({ d: [{ Url: "https://qino.test/site/sitemap.xml", UrlCount: 15, Status: "Success" }] }));
        if (u.includes("GetLinkCounts")) return new Response(JSON.stringify({ d: { Links: [{ Count: 18 }], TotalPages: 1 } }));
        return new Response(JSON.stringify({ d: [] }));
      }) as typeof fetch,
    });

    // Combined & filtered stats
    assertEquals((await pageStats(app, "all")).get("/site")?.clicks, 50);
    assertEquals((await pageStats(app, "google")).get("/site")?.clicks, 40);
    assertEquals((await pageStats(app, "bing")).get("/site")?.clicks, 10);
    const combined = await rankingSummary(app, "all");
    assertEquals(combined?.clicks, 50);
    assertEquals(combined?.backlinks, 18);

    // Render all / google / bing views
    await app.fetch(new Request("https://qino.test/site/check-all"));
    assertStringIncludes(allOut, "class=CmsRanking");
    assertStringIncludes(allOut, "data-switch-source=all");
    assertStringIncludes(allOut, "Google + Bing");
    assertStringIncludes(allOut, "google keyword");
    assertStringIncludes(allOut, "bing keyword");
    assertStringIncludes(allOut, "18 backlinks");

    await app.fetch(new Request("https://qino.test/site/check-google"));
    assertStringIncludes(googleOut, "google keyword");
    assertEquals(googleOut.includes("bing keyword"), false);

    await app.fetch(new Request("https://qino.test/site/check-bing"));
    assertStringIncludes(bingOut, "bing keyword");
    assertEquals(bingOut.includes("google keyword"), false);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

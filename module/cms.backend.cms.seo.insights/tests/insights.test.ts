import { test } from "node:test";
import { createHash } from "node:crypto";
import { App, fs, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { classifyCrawler, classifyReferrer, isScannerNoise, runSeoInsights } from "../insights.ts";
import * as plugin from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const md5 = (v: string) => createHash("md5").update(v).digest("hex");

test("cms.backend.cms.seo.insights: classifiers and metadata work", () => {
  assertEquals(manifest.name, "cms.backend.cms.seo.insights");
  assertEquals(typeof plugin.install, "function");
  assertEquals(typeof plugin.backendDashboardWidget, "function");
  assertEquals(typeof plugin.cms.node.render, "function");
  assertEquals(typeof plugin.cms.node.api, "function");

  assertEquals(classifyReferrer("chatgpt.com"), "ai");
  assertEquals(classifyReferrer("www.perplexity.ai"), "ai");
  assertEquals(classifyReferrer("www.google.ch"), "search");
  assertEquals(classifyReferrer("linkedin.com"), "social");
  assertEquals(classifyReferrer("partner.example.ch"), "web");

  assertEquals(classifyCrawler("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)")?.name, "Googlebot");
  assertEquals(classifyCrawler("Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.0)")?.category, "ai");
  assertEquals(classifyCrawler("Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/135.0"), undefined);

  assertEquals(isScannerNoise("/wp-login.php"), true);
  assertEquals(isScannerNoise("/.env"), true);
  assertEquals(isScannerNoise("/old-service-page"), false);
});

test("cms.backend.cms.seo.insights: aggregates referrers, AI traffic, backlinks, 404s, crawlers and UTM", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/" });
  app.stores.add(import.meta.resolve("../../store.json"))
    .add("error_report")
    .add("cms.backend.cms.seo.insights");
  await app.init();
  try {
    const now = unixTime();
    const addUrl = async (url: string) => await app.db.table("log_url").insert({ hash: md5(url), url });
    const addUa = async (ua: string) => await app.db.table("log_user_agent").insert({ user_agent: ua });
    const addClient = async (hash: string) => await app.db.table("client").insert({ hash });

    const c1 = await addClient("c1hash");
    const c2 = await addClient("c2hash");
    const uaHuman = await addUa("Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0");
    const uaGoogle = await addUa("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
    const uaGpt = await addUa("Mozilla/5.0 (compatible; GPTBot/1.0; +https://openai.com/gptbot)");

    const uHome = await addUrl("https://qino.test/de");
    const uAbout = await addUrl("https://qino.test/de/about?utm_source=newsletter&utm_medium=email&utm_campaign=launch");
    const uRefAi = await addUrl("https://chatgpt.com/c/abc");
    const uRefBlog = await addUrl("https://partner.ch/blog/qino-review");
    const uRefOwn = await addUrl("https://qino.test/de/nav");
    const uEmpty = await addUrl("");

    // Human visit from ChatGPT
    await app.db.table("log").insert({ time: now - 60, post: "", client_id: c1, user_agent_id: uaHuman, url_id: uHome, referer_id: uRefAi });
    // Human visit from external blog + UTM
    await app.db.table("log").insert({ time: now - 50, post: "", client_id: c2, user_agent_id: uaHuman, url_id: uAbout, referer_id: uRefBlog });
    // Internal navigation (must NOT count as external referrer)
    await app.db.table("log").insert({ time: now - 40, post: "", client_id: c1, user_agent_id: uaHuman, url_id: uAbout, referer_id: uRefOwn });
    // Crawlers
    await app.db.table("log").insert({ time: now - 30, post: "", user_agent_id: uaGoogle, url_id: uHome, referer_id: uEmpty });
    await app.db.table("log").insert({ time: now - 20, post: "", user_agent_id: uaGpt, url_id: uAbout, referer_id: uEmpty });

    // 404 reports: 1 broken internal link, 1 broken external backlink, 1 scanner probe
    const isoNow = new Date((now - 10) * 1000).toISOString().slice(0, 19).replace("T", " ");
    await app.db.table("m_error_report").insert({
      time: isoNow, source: "404", file: "/de/broken-internal", request: "https://qino.test/de/broken-internal",
      referer: "https://qino.test/de", bot: 0, message: "404", backtrace: "[]",
    });
    await app.db.table("m_error_report").insert({
      time: isoNow, source: "404", file: "/old-landing", request: "https://qino.test/old-landing",
      referer: "https://partner.ch/old-link", bot: 0, message: "404", backtrace: "[]",
    });
    await app.db.table("m_error_report").insert({
      time: isoNow, source: "404", file: "/wp-login.php", request: "https://qino.test/wp-login.php",
      referer: "", bot: 1, message: "404", backtrace: "[]",
    });

    const report = await runSeoInsights(app, { days: 30, host: "qino.test" });
    assertEquals(report.hasErrorReport, true);
    assertEquals(report.kpis.pageViews, 3);
    assertEquals(report.kpis.externalVisits, 2);
    assertEquals(report.kpis.aiVisits, 1);
    assertEquals(report.kpis.botHits, 2);
    assertEquals(report.kpis.notFoundHits, 2);
    assertEquals(report.kpis.scannerNotFoundHits, 1);

    assert(report.referrers.some((r) => r.host === "chatgpt.com" && r.category === "ai"));
    assert(report.referrers.some((r) => r.host === "partner.ch" && r.category === "web"));
    assert(!report.referrers.some((r) => r.host === "qino.test"));
    assertEquals(report.backlinks.some((b) => b.host === "partner.ch" && b.target === "/de/about"), true);
    assertEquals(report.crawlers.some((c) => c.name === "Googlebot" && c.category === "search"), true);
    assertEquals(report.crawlers.some((c) => c.name === "GPTBot" && c.category === "ai"), true);
    assertEquals(report.utmCampaigns[0]?.source, "newsletter");
    assertEquals(report.notFound[0]?.path, "/de/broken-internal");
    assertEquals(report.notFound[0]?.kind, "internal");
    assertEquals(report.notFound[1]?.path, "/old-landing");
    assertEquals(report.notFound[1]?.kind, "external");

    // Render check + dashboard widget
    const beNode = await cms(app).nodeByModule("cms.backend.cms.seo.insights");
    assert(beNode);
    let out = "";
    app.on("render", async ({ ctx }) => {
      if (ctx.req.appPath !== "run-insights") return;
      out = String(await plugin.cms.node.render(beNode!, { ctx }));
      ctx.res.html.content = out;
    });
    await app.fetch(new Request("https://qino.test/run-insights"));
    assertStringIncludes(out, "chatgpt.com");
    assertStringIncludes(out, "/de/broken-internal");
    assertStringIncludes(out, "Googlebot");
    assertStringIncludes(out, "newsletter");

    const widget = String(await plugin.backendDashboardWidget(app));
    assertStringIncludes(widget, "2");
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

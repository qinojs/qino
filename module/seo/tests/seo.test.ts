import { test } from "node:test";
import { App, fs, login } from "@qino/qino";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "@qino/qino/tests";

import {
  bingSubmitSitemap,
  detectSnippet,
  extractMetaContent,
  extractServiceValue,
  gscInspectUrl,
  gscProperties,
  gscSummary,
  invalidateCache,
  normalizeFilePath,
  normalizeStatsPath,
  notifyIndexNow,
  pageStats,
  rankingOpportunities,
  registerService,
  syncBingWebmaster,
  syncSearchConsole,
  verifyLive,
} from "../mod.ts";

async function createApp() {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("seo");
  await app.init();
  return {
    app,
    async close() {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await app.db.close();
      await fs.remove(dir, { recursive: true });
    },
  };
}

test("seo serves robots.txt and a cached sitemap from seo:sitemap entries", async () => {
  const { app, close } = await createApp();
  try {
    const robots = await app.fetch(new Request("https://qino.test/site/robots.txt"));
    assertEquals(robots.headers.get("content-type"), "text/plain; charset=utf-8");
    assertEquals(await robots.text(), "User-agent: *\nAllow: /\n\nSitemap: https://qino.test/site/sitemap.xml\n");

    const en = "https://qino.test/site/about", de = "https://qino.test/site/ueber";
    app.on("seo:sitemap", ({ base, urls }) => {
      urls.push(base + "a&b", { url: { en, de }, lastmod: 1726560000, image: base + "main.png" });
    });
    const res = await app.fetch(new Request("https://qino.test/site/sitemap.xml"));
    assertEquals(res.headers.get("cache-control"), "public, max-age=3600");
    const xml = await res.text();
    const extra = `<lastmod>2024-09-17T08:00:00.000Z</lastmod><image:image><image:loc>https://qino.test/site/main.png</image:loc></image:image>`
      + `<xhtml:link rel="alternate" hreflang="en" href="${en}"/><xhtml:link rel="alternate" hreflang="de" href="${de}"/><xhtml:link rel="alternate" hreflang="x-default" href="${en}"/>`;
    assertEquals(xml.split("\n").slice(2, -2), [
      `<url><loc>https://qino.test/site/a&amp;b</loc></url>`,
      `<url><loc>${en}</loc>${extra}</url>`,
      `<url><loc>${de}</loc>${extra}</url>`,
    ]);

    app.on("seo:sitemap", ({ urls }) => { urls.push("https://qino.test/site/shop/"); });
    const cached = await (await app.fetch(new Request("https://qino.test/site/sitemap.xml"))).text();
    assertEquals(cached, xml);

    invalidateCache(app);
    const fresh = await (await app.fetch(new Request("https://qino.test/site/sitemap.xml"))).text();
    assertStringIncludes(fresh, "<loc>https://qino.test/site/shop/</loc>");
  } finally {
    await close();
  }
});

test("seo appends custom robots rules and serves llms.txt", async () => {
  const { app, close } = await createApp();
  try {
    await app.settings.seo.robots("User-agent: GPTBot\nDisallow: /");
    const robots = await (await app.fetch(new Request("https://qino.test/site/robots.txt"))).text();
    assertStringIncludes(robots, "User-agent: GPTBot\nDisallow: /");
    assertEquals((await verifyLive(app, "https://qino.test/site/")).robotsBlocked, false, "one crawler, not all");

    const missingLlms = await app.fetch(new Request("https://qino.test/site/llms.txt"));
    assertEquals(missingLlms.status, 404);

    await app.settings.seo.llms("# Qino Demo\n> Fast CMS");
    invalidateCache(app);
    app.on("seo:llms", ({ lines }) => { lines.push("## Docs\n- /docs"); });
    const llms = await app.fetch(new Request("https://qino.test/site/llms.txt"));
    assertEquals(llms.status, 200);
    assertEquals(llms.headers.get("content-type"), "text/plain; charset=utf-8");
    assertEquals(await llms.text(), "# Qino Demo\n> Fast CMS\n\n## Docs\n- /docs\n");
  } finally {
    await close();
  }
});

test("seo serves verification files, .well-known files and IndexNow key", async () => {
  const { app, close } = await createApp();
  try {
    await app.settings.seo.files({
      "google123456.html": "google-site-verification: google123456.html",
      "BingSiteAuth.xml": "<users><user>ABC</user></users>",
      ".well-known/security.txt": "Contact: mailto:sec@qino.test\n",
      ".well-known/gpc.json": '{"gpc":true}',
    });
    await app.settings.seo.indexnow("abcdef1234567890");

    const g = await app.fetch(new Request("https://qino.test/site/google123456.html"));
    assertEquals(g.status, 200);
    assertEquals(g.headers.get("content-type"), "text/html; charset=utf-8");
    assertEquals(await g.text(), "google-site-verification: google123456.html");

    const bing = await app.fetch(new Request("https://qino.test/site/BingSiteAuth.xml"));
    assertEquals(bing.headers.get("content-type"), "application/xml; charset=utf-8");

    const sec = await app.fetch(new Request("https://qino.test/site/.well-known/security.txt"));
    assertEquals(sec.headers.get("content-type"), "text/plain; charset=utf-8");
    assertEquals(await sec.text(), "Contact: mailto:sec@qino.test\n");

    const gpc = await app.fetch(new Request("https://qino.test/site/.well-known/gpc.json"));
    assertEquals(gpc.headers.get("content-type"), "application/json; charset=utf-8");

    const idx = await app.fetch(new Request("https://qino.test/site/abcdef1234567890.txt"));
    assertEquals(idx.status, 200);
    assertEquals(await idx.text(), "abcdef1234567890");
  } finally {
    await close();
  }
});

test("seo injects meta tags, links, title affixes and analytics services with CSP", async () => {
  const { app, close } = await createApp();
  try {
    app.on("render", ({ ctx }) => {
      ctx.res.html.title = "Home";
      ctx.res.html.content = "<main>Hello</main>";
    });
    await app.settings.core.csp.enable("enforce");
    await app.settings.seo.titlePrefix("Qino | ");
    await app.settings.seo.titleSuffix(" — Site");
    await app.settings.seo.meta({
      "google-site-verification": "tok-google",
      "msvalidate.01": "tok-bing",
      "ahrefs-site-verification": "tok-ahrefs",
    });
    await app.settings.seo.links("me https://mastodon.social/@qino\nhub https://pubsubhubbub.appspot.com/\n# comment");
    await app.settings.seo.services({
      ga4: "G-TEST123456",
      plausible: "qino.test",
      clarity: "clarity123",
      meta_pixel: "123456789012",
      custom_one: "ok",
    });
    registerService(app, {
      id: "custom_one",
      label: "Custom",
      group: "analytics",
      placeholder: "",
      validate: (v) => v === "ok",
      apply: (ctx) => { ctx.res.html.head += "<!-- custom-service -->\n"; },
    });

    const res = await app.fetch(new Request("https://qino.test/site/"));
    assertEquals(res.status, 200);
    const body = await res.text();
    const csp = res.headers.get("content-security-policy") ?? "";

    assertStringIncludes(body, "<title>Qino | Home — Site</title>");
    assertStringIncludes(body, '<meta name="google-site-verification" content="tok-google">');
    assertStringIncludes(body, '<meta name="msvalidate.01" content="tok-bing">');
    assertStringIncludes(body, '<meta name="ahrefs-site-verification" content="tok-ahrefs">');
    assertStringIncludes(body, '<link rel=me href="https://mastodon.social/@qino">');
    assertStringIncludes(body, '<link rel=hub href="https://pubsubhubbub.appspot.com/">');
    assertStringIncludes(body, "https://www.googletagmanager.com/gtag/js?id=G-TEST123456");
    assertStringIncludes(body, 'data-domain="qino.test"');
    assertStringIncludes(body, "https://www.clarity.ms/tag/");
    assertStringIncludes(body, "https://connect.facebook.net/en_US/fbevents.js");
    assertStringIncludes(body, "<!-- custom-service -->");

    assertStringIncludes(csp, "https://www.googletagmanager.com");
    assertStringIncludes(csp, "https://plausible.io");
    assertStringIncludes(csp, "https://www.clarity.ms");
    assertStringIncludes(csp, "https://connect.facebook.net");
    assertStringIncludes(csp, "'sha256-");
  } finally {
    await close();
  }
});

test("seo notifyIndexNow posts valid payload and helpers reject unsafe inputs", async () => {
  const { app, close } = await createApp();
  try {
    await assertRejects(() => notifyIndexNow(app, ["https://qino.test/site/a"]), Error, "not configured");

    await app.settings.seo.indexnow("deadbeef12345678");
    let captured: { url: string; body: Record<string, unknown> } | undefined;
    const result = await notifyIndexNow(app, ["https://qino.test/site/a", "https://qino.test/site/a", "not-a-url"], {
      endpoint: "https://indexnow.test/submit",
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        captured = { url: String(url), body: JSON.parse(String(init?.body)) };
        return new Response(null, { status: 200 });
      }) as typeof fetch,
    });
    assertEquals(result, { ok: true, status: 200, count: 1 });
    assertEquals(captured, {
      url: "https://indexnow.test/submit",
      body: {
        host: "qino.test",
        key: "deadbeef12345678",
        keyLocation: "https://qino.test/site/deadbeef12345678.txt",
        urlList: ["https://qino.test/site/a"],
      },
    });

    assertEquals(extractMetaContent('<meta name="google-site-verification" content="abc123" />'), "abc123");
    assertEquals(extractMetaContent("plain-code"), "plain-code");
    assertEquals(normalizeFilePath("/.well-known/security.txt"), ".well-known/security.txt");
    assertThrows(() => normalizeFilePath("../etc/passwd"), Error, "Invalid file path");
    assertThrows(() => normalizeFilePath("foo//bar"), Error, "Invalid file path");
  } finally {
    await close();
  }
});

test("seo extracts clean IDs from pasted provider script snippets and excludes signed-in users", async () => {
  const { app, close } = await createApp();
  try {
    assertEquals(extractServiceValue(app, "ga4", `<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC12345"></script>`), "G-ABC12345");
    assertEquals(extractServiceValue(app, "gtm", `(window,document,'script','dataLayer','GTM-W12345');`), "GTM-W12345");
    assertEquals(extractServiceValue(app, "plausible", `<script defer data-domain="qino.ch" src="https://plausible.io/js/script.js"></script>`), "qino.ch");
    assertEquals(extractServiceValue(app, "plausible", `<script defer data-domain="qino.ch" src="https://stats.qino.ch/js/script.js"></script>`), "qino.ch|https://stats.qino.ch/js/script.js");
    assertEquals(extractServiceValue(app, "umami", `<script defer src="https://analytics.qino.ch/script.js" data-website-id="1234-abcd"></script>`), "1234-abcd|https://analytics.qino.ch/script.js");
    assertEquals(extractServiceValue(app, "fathom", `<script src="https://cdn.usefathom.com/script.js" data-site="ABCDEFGH" defer></script>`), "ABCDEFGH");
    assertEquals(extractServiceValue(app, "pirsch", `<script defer src="https://api.pirsch.io/pa.js" data-code="pirsch_123"></script>`), "pirsch_123");
    assertEquals(extractServiceValue(app, "cloudflare", `<script defer src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "0123456789abcdef0123456789abcdef"}'></script>`), "0123456789abcdef0123456789abcdef");
    assertEquals(extractServiceValue(app, "clarity", `})(window, document, "clarity", "script", "abc12345");`), "abc12345");
    assertEquals(extractServiceValue(app, "hotjar", `h._hjSettings={hjid:3456789,hjsv:6};`), "3456789");
    assertEquals(extractServiceValue(app, "meta_pixel", `fbq('init', '987654321012345');`), "987654321012345");
    assertEquals(extractServiceValue(app, "google_ads", `gtag('config', 'AW-123456789');`), "AW-123456789");
    assertEquals(extractServiceValue(app, "tiktok_pixel", `ttq.load('C1234567890ABC');`), "C1234567890ABC");
    assertEquals(extractServiceValue(app, "pinterest_tag", `pintrk('load', '2612345678901');`), "2612345678901");
    assertEquals(extractServiceValue(app, "microsoft_uet", `{ti:"12345678"}`), "12345678");
    assertEquals(extractServiceValue(app, "matomo", `var u="//matomo.qino.ch/"; _paq.push(['setSiteId', '7']);`), "https://matomo.qino.ch/|7");

    // Signed-in users do not receive analytics scripts by default, but still keep verification meta tags
    const usrId = await app.db.table("usr").insert({ superuser: 1, active: 1 });
    await app.settings.seo.meta({ "google-site-verification": "keep-me" });
    await app.settings.seo.services({ ga4: "G-SECRET999" });
    app.on("route", async ({ ctx }) => { await login(ctx, usrId!); });
    app.on("render", ({ ctx }) => { ctx.res.html.content = "<p>ok</p>"; });

    const loggedIn = await (await app.fetch(new Request("https://qino.test/site/"))).text();
    assertStringIncludes(loggedIn, '<meta name="google-site-verification" content="keep-me">');
    assertEquals(loggedIn.includes("G-SECRET999"), false);

    await app.settings.seo.excludeLoggedIn(false);
    const included = await (await app.fetch(new Request("https://qino.test/site/"))).text();
    assertStringIncludes(included, "G-SECRET999");
  } finally {
    await close();
  }
});

test("seo detectSnippet recognizes meta tags, links, files, and services", async () => {
  const { app, close } = await createApp();
  try {
    assertEquals(detectSnippet(app, `<meta name="google-site-verification" content="g-tok" />`), {
      kind: "meta", key: "google-site-verification", value: "g-tok", label: "Google Search Console",
    });
    assertEquals(detectSnippet(app, `<link rel="me" href="https://mastodon.social/@qino">`), {
      kind: "link", rel: "me", href: "https://mastodon.social/@qino", label: 'link rel="me"',
    });
    assertEquals(detectSnippet(app, "google1234abcd5678.html"), {
      kind: "file", path: "google1234abcd5678.html", content: "google-site-verification: google1234abcd5678.html", label: "Google Search Console HTML",
    });
    assertEquals(detectSnippet(app, "did:plc:abcdefghijklmnop123456"), {
      kind: "file", path: ".well-known/atproto-did", content: "did:plc:abcdefghijklmnop123456", label: "Bluesky Handle (atproto-did)",
    });
    assertEquals(detectSnippet(app, "G-QUICK12345"), {
      kind: "service", id: "ga4", value: "G-QUICK12345", label: "Google Analytics 4",
    });
    assertEquals(detectSnippet(app, `<script defer data-domain="qino.ch" src="https://plausible.io/js/script.js"></script>`), {
      kind: "service", id: "plausible", value: "qino.ch", label: "Plausible Analytics",
    });
    assertEquals(detectSnippet(app, `<script data-goatcounter="https://qino.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>`), {
      kind: "service", id: "goatcounter", value: "https://qino.goatcounter.com/count", label: "GoatCounter",
    });
    assertEquals(detectSnippet(app, `snaptr('init', '12345678-1234-1234-1234-1234567890ab');`), {
      kind: "service", id: "snap_pixel", value: "12345678-1234-1234-1234-1234567890ab", label: "Snapchat Pixel",
    });
    assertEquals(detectSnippet(app, `rdt('init', 't2_abcdef12');`), {
      kind: "service", id: "reddit_pixel", value: "t2_abcdef12", label: "Reddit Pixel",
    });
    assertEquals(detectSnippet(app, "just some random text"), undefined);
  } finally {
    await close();
  }
});

test("seo blockIndexing sends X-Robots-Tag and Disallow: /, and emits WebSite/Organization JSON-LD", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("seo").add("identity");
  await app.init();
  try {
    app.on("render", ({ ctx }) => { ctx.res.html.content = "<main>Home</main>"; });
    await app.settings.identity.name("Qino Studio");
    await app.settings.identity.organization.name("Qino AG");
    await app.settings.seo.links("me https://mastodon.social/@qino");

    const home = await app.fetch(new Request("https://qino.test/site/"));
    assertEquals(home.headers.get("x-robots-tag"), null);
    const body = await home.text();
    assertStringIncludes(body, '"@type":"WebSite"');
    assertStringIncludes(body, '"name":"Qino Studio"');
    assertStringIncludes(body, '"@type":"Organization"');
    assertStringIncludes(body, '"sameAs":["https://mastodon.social/@qino"]');

    await app.settings.seo.blockIndexing(true);
    invalidateCache(app);
    const blocked = await app.fetch(new Request("https://qino.test/site/"));
    assertEquals(blocked.headers.get("x-robots-tag"), "noindex, nofollow");
    const robots = await (await app.fetch(new Request("https://qino.test/site/robots.txt"))).text();
    assertEquals(robots, "User-agent: *\nDisallow: /\n");

    const report = await verifyLive(app, "https://qino.test/site/");
    assertEquals(report.blockIndexing, true);
    assertEquals(report.robots.ok, true);
    assertEquals(report.sitemap.ok, true);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("seo syncs Google Search Console properties and aggregates page stats", async () => {
  const { app, close } = await createApp();
  try {
    const props = await gscProperties(app, {
      bearer: "fake-token",
      fetcher: (async () => new Response(JSON.stringify({
        siteEntry: [
          { siteUrl: "https://qino.test/", permissionLevel: "siteOwner" },
          { siteUrl: "sc-domain:qino.test", permissionLevel: "siteOwner" },
        ],
      }))) as typeof fetch,
    });
    assertEquals(props.length, 2);
    assertEquals(props[0].siteUrl, "https://qino.test/");

    const ranges = new Set<number>();
    const synced = await syncSearchConsole(app, {
      bearer: "fake-token",
      property: "sc-domain:qino.test",
      days: 28,
      fetcher: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/sitemaps")) {
          return new Response(JSON.stringify({
            sitemap: [{ path: "https://qino.test/site/sitemap.xml", lastDownloaded: "2026-12-17T00:00:00Z", warnings: "0", errors: "0", contents: [{ submitted: "12" }] }],
          }));
        }
        const body = JSON.parse(String(init?.body ?? "{}")) as { dimensions?: string[]; startDate: string; endDate: string };
        ranges.add((Date.parse(body.endDate) - Date.parse(body.startDate)) / 86_400_000 + 1); // both days count
        const dims = (body.dimensions ?? []).join(",");
        if (dims === "page") {
          return new Response(JSON.stringify({
            rows: [
              { keys: ["https://qino.test/site/about/"], clicks: 12, impressions: 200, ctr: 0.06, position: 4.5 },
              { keys: ["http://qino.test/site/about"], clicks: 8, impressions: 100, ctr: 0.08, position: 7.5 },
              { keys: ["https://qino.test/site/"], clicks: 50, impressions: 500, ctr: 0.1, position: 2.0 },
            ],
          }));
        }
        if (dims === "page,query") {
          return new Response(JSON.stringify({
            rows: [
              { keys: ["https://qino.test/site/about/", "qino cms"], clicks: 10, impressions: 120, ctr: 0.08, position: 3.2 },
            ],
          }));
        }
        if (dims === "date") {
          return new Response(JSON.stringify({ rows: [{ keys: ["2026-12-15"], clicks: 30, impressions: 400 }, { keys: ["2026-12-16"], clicks: 40, impressions: 400 }] }));
        }
        if (dims === "device") {
          return new Response(JSON.stringify({ rows: [{ keys: ["DESKTOP"], clicks: 45, impressions: 500 }, { keys: ["MOBILE"], clicks: 25, impressions: 300 }] }));
        }
        if (dims === "country") {
          return new Response(JSON.stringify({ rows: [{ keys: ["che"], clicks: 60, impressions: 700 }] }));
        }
        return new Response(JSON.stringify({ rows: [] }));
      }) as typeof fetch,
    });
    assertEquals([...ranges], [28], "both periods are as long");
    assertEquals(synced, { synced: 3, property: "sc-domain:qino.test", days: 28 });

    const stats = await pageStats(app);
    assertEquals(normalizeStatsPath("https://qino.test/site/about/"), "/site/about");
    const about = stats.get("/site/about")!;
    assertEquals(about.clicks, 20);
    assertEquals(about.impressions, 300);
    assertEquals(about.queries[0]?.q, "qino cms");
    assertEquals(Number(about.position.toFixed(1)), 5.5);
    assertEquals(stats.get("/site")?.clicks, 50);

    const summary = await gscSummary(app);
    assertEquals(summary?.clicks, 70);
    assertEquals(summary?.topQueries[0]?.q, "qino cms");
    assertEquals(summary?.devices.length, 2);
    assertEquals(summary?.countries[0]?.country, "CHE");
    assertEquals(summary?.sitemaps[0]?.submitted, 12);

    const inspected = await gscInspectUrl(app, "https://qino.test/site/", {
      bearer: "fake-token",
      property: "sc-domain:qino.test",
      fetcher: (async () => new Response(JSON.stringify({
        inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", googleCanonical: "https://qino.test/site/" } },
      }))) as typeof fetch,
    });
    assertEquals(inspected.verdict, "PASS");
    assertEquals(inspected.coverageState, "Submitted and indexed");

    const opps = await rankingOpportunities(app);
    assertEquals(opps.some((o) => o.kind === "almost_page_1" && o.url.includes("/about")), true);

    const submitted = await bingSubmitSitemap(app, "https://qino.test/site/sitemap.xml", {
      apiKey: "bing-k",
      siteUrl: "https://qino.test/",
      fetcher: (async () => new Response(JSON.stringify({ d: null }))) as typeof fetch,
    });
    assertEquals(submitted, { ok: true, feedUrl: "https://qino.test/site/sitemap.xml" });

    // a sitemap Bing has not fetched yet is no error, and its placeholder date is none
    const feeds = [["1", -11644473600000, "Pending"], ["2", 1760000000000, "Failed"], ["3", 1760000000000, "Success"]]
      .map(([Url, ms, Status]) => ({ Url, LastCrawled: `/Date(${ms})/`, Status }));
    await syncBingWebmaster(app, {
      apiKey: "bing-k",
      siteUrl: "https://qino.test/",
      fetcher: (async (url: string) => new Response(JSON.stringify({ d: url.includes("/GetFeeds?") ? feeds : [] }))) as unknown as typeof fetch,
    });
    const { sitemaps } = JSON.parse(String(await app.settings.seo.bing.summary));
    assertEquals(sitemaps.map((m: { lastDownloaded: string; errors: number }) => [m.lastDownloaded, m.errors]), [["", 0], ["2025-10-09", 1], ["2025-10-09", 0]]);
  } finally {
    await close();
  }
});

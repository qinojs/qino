import { test } from "node:test";
import { ApiError, App, fs } from "@qino/qino";
import { assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import api from "../nodeApi.ts";
import { backendDashboardWidget, cms } from "../plugin.ts";
import { render } from "../render.ts";
import manifest from "../manifest.json" with { type: "json" };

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

test("cms.backend.cms.seo: metadata and plugin hooks are wired", () => {
  assertEquals(manifest.name, "cms.backend.cms.seo");
  assertEquals(manifest.dependencies, ["seo", "cms.backend.cms"]);
  assertEquals(typeof cms.node.render, "function");
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.cms.seo: nodeApi validates and persists settings, meta, files and services", async () => {
  const { app, close } = await createApp();
  const node = { app } as never;
  const ctx = { req: { url: new URL("https://qino.test/site/"), appUrl: "/site/" } } as never;
  try {
    await api(node, {
      save: {
        titlePrefix: "Site | ",
        titleSuffix: " — Qino",
        robots: "User-agent: GPTBot\nDisallow: /",
        llms: "# Demo",
        links: "me https://mastodon.social/@qino",
        excludeLoggedIn: false,
      },
    }, ctx);

    assertEquals(await app.settings.seo.titlePrefix, "Site | ");
    assertEquals(await app.settings.seo.titleSuffix, " — Qino");
    assertEquals(await app.settings.seo.robots, "User-agent: GPTBot\nDisallow: /");
    assertEquals(await app.settings.seo.llms, "# Demo");
    assertEquals(await app.settings.seo.excludeLoggedIn, false);

    // Meta extraction from pasted <meta> tag + deletion
    await api(node, {
      meta: {
        "google-site-verification": '<meta name="google-site-verification" content="abc-123" />',
        "custom-verify": "xyz",
      },
    }, ctx);
    assertEquals(await app.settings.seo.meta["google-site-verification"], "abc-123");
    assertEquals(await app.settings.seo.meta["custom-verify"], "xyz");

    await api(node, { deleteMeta: "custom-verify" }, ctx);
    assertEquals(await app.settings.seo.meta["custom-verify"], undefined);

    await assertRejects(() => api(node, { meta: { "bad name!": "x" } }, ctx), Error, "Invalid meta name");

    // Verification & standard files + traversal guard
    await api(node, { file: { path: "/.well-known/security.txt", content: "Contact: mailto:sec@qino.test" } }, ctx);
    assertEquals(await app.settings.seo.files[".well-known/security.txt"], "Contact: mailto:sec@qino.test");
    await assertRejects(() => api(node, { file: { path: "../secret.txt", content: "no" } }, ctx), Error, "Invalid file path");
    await assertRejects(() => api(node, { file: { path: "ads.txt", content: "   " } }, ctx), ApiError, "must not be empty");
    await api(node, { deleteFile: ".well-known/security.txt" }, ctx);
    assertEquals(await app.settings.seo.files[".well-known/security.txt"], undefined);

    // Services validation & smart snippet extraction
    const svcRes = await api(node, {
      service: {
        ga4: `<script async src="https://www.googletagmanager.com/gtag/js?id=G-12345ABCDE"></script>`,
        plausible: `<script defer data-domain="qino.test" src="https://plausible.io/js/script.js"></script>`,
        matomo: "https://matomo.qino.test|3",
        meta_pixel: "fbq('init', '1234567890');",
      },
    }, ctx) as { done: boolean; services: Record<string, string> };
    assertEquals(svcRes.services.ga4, "G-12345ABCDE");
    assertEquals(svcRes.services.plausible, "qino.test");
    assertEquals(svcRes.services.meta_pixel, "1234567890");
    assertEquals(await app.settings.seo.services.ga4, "G-12345ABCDE");
    assertEquals(await app.settings.seo.services.plausible, "qino.test");
    await assertRejects(() => api(node, { service: { ga4: "not-a-ga4-id" } }, ctx), Error, "Invalid value");
    await assertRejects(() => api(node, { service: { unknown_svc: "123" } }, ctx), Error, "Unknown service");

    // IndexNow key generation & validation
    await assertRejects(() => api(node, { save: { indexnow: "short" } }, ctx), ApiError, "IndexNow key");
    const gen = await api(node, { generateIndexNow: true }, ctx) as { done: boolean; key: string };
    assertEquals(gen.done, true);
    assertEquals(gen.key.length, 32);
    assertEquals(await app.settings.seo.indexnow, gen.key);

    // Universal Quick-Paste (meta, file, link, service)
    await api(node, { quickPaste: `<meta name="ahrefs-site-verification" content="ahrefs-999">` }, ctx);
    assertEquals(await app.settings.seo.meta["ahrefs-site-verification"], "ahrefs-999");
    await api(node, { quickPaste: "did:plc:qino1234567890" }, ctx);
    assertEquals(await app.settings.seo.files[".well-known/atproto-did"], "did:plc:qino1234567890");
    await api(node, { quickPaste: `<link rel="me" href="https://mastodon.social/@test">` }, ctx);
    assertStringIncludes(String(await app.settings.seo.links), "me https://mastodon.social/@test");
    await api(node, { quickPaste: "GTM-QUICK99" }, ctx);
    assertEquals(await app.settings.seo.services.gtm, "GTM-QUICK99");
    await assertRejects(() => api(node, { quickPaste: "unrecognized noise" }, ctx), ApiError, "Could not recognize");

    // llms.txt template generator
    app.on("seo:sitemap", ({ base, urls }) => { urls.push(base + "docs"); });
    const llmsGen = await api(node, { generateLlms: true }, ctx) as { done: boolean; llms: string };
    assertEquals(llmsGen.done, true);
    assertStringIncludes(llmsGen.llms, "# qino.test");
    assertEquals(llmsGen.llms.includes("## Pages"), false); // would suppress the page list of cms.seo

    // Staging toggle & live verify
    await api(node, { save: { blockIndexing: true, structuredData: false } }, ctx);
    assertEquals(await app.settings.seo.blockIndexing, true);
    assertEquals(await app.settings.seo.structuredData, false);
    const live = await api(node, { verifyLive: true }, ctx) as { blockIndexing: boolean; sitemap: { urls: number } };
    assertEquals(live.blockIndexing, true);
    assertEquals(live.sitemap.urls, 1);
  } finally {
    await close();
  }
});

test("cms.backend.cms.seo: render and dashboard widget output expected sections", async () => {
  const { app, close } = await createApp();
  try {
    await app.settings.seo.meta({ "google-site-verification": "g-code", "my-custom-tag": "val" });
    await app.settings.seo.files({ "ads.txt": "google.com, pub-123, DIRECT" });
    await app.settings.seo.services({ ga4: "G-TEST999999" });
    await app.settings.seo.indexnow("1234567890abcdef");

    const node = { app, cms: { nodeByModule: async () => undefined } } as never;
    const ctx = { app, req: { url: new URL("https://qino.test/site/"), appUrl: "/site/" } } as never;
    const out = String(await render(node, { ctx }));

    assertStringIncludes(out, 'class=CmsSeo');
    assertStringIncludes(out, 'data-quick-paste');
    assertStringIncludes(out, '✓ Google Search Console');
    assertStringIncludes(out, 'href="/site/robots.txt"');
    assertStringIncludes(out, 'href="/site/sitemap.xml"');
    assertStringIncludes(out, 'data-copy-url="/site/sitemap.xml"');
    assertStringIncludes(out, 'data-title-preview');
    assertStringIncludes(out, 'data-generate-llms');
    assertStringIncludes(out, 'data-file-upload');
    assertStringIncludes(out, 'data-meta="google-site-verification" value="g-code"');
    assertStringIncludes(out, 'data-delete-meta="my-custom-tag"');
    assertStringIncludes(out, 'href="/site/ads.txt"');
    assertStringIncludes(out, 'data-service="ga4" value="G-TEST999999"');
    assertStringIncludes(out, '1234567890abcdef.txt');

    const robotsPart = String(await cms.node.parts.robotsPreview(node, { ctx }));
    assertStringIncludes(robotsPart, "Sitemap: https://qino.test/site/sitemap.xml");
    const filesPart = String(await cms.node.parts.files(node, { ctx }));
    assertStringIncludes(filesPart, 'href="/site/ads.txt"');
    const metaPart = String(await cms.node.parts.metaList(node));
    assertStringIncludes(metaPart, 'data-delete-meta="my-custom-tag"');
    const svcPart = String(await cms.node.parts.serviceList(node));
    assertStringIncludes(svcPart, 'data-delete-service="ga4"');

    const widget = String(await backendDashboardWidget(app));
    assertStringIncludes(widget, "<b>3</b>");
    assertStringIncludes(widget, "<b>1</b>");
    assertStringIncludes(widget, "IndexNow:");
  } finally {
    await close();
  }
});

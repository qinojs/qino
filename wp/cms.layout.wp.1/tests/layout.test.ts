import { test } from "node:test";
import { stat } from "node:fs/promises";
import { App, AccessError, fs, getCtx, invoke, requestStorage, runAs, u2Root } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { assert, assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";

import { applyDesign, extractDesignFromHtml, extractDesignFromJson, fetchDesignFromUrl } from "../mod.ts";
import { cms as layout } from "../plugin.ts";
import { importWxr } from "../../wp.import/mod.ts";

const NAME = "cms.layout.wp.1";

async function fixture(extraWp: string[] = [], extraCore: string[] = []) {
  const dir = await fs.tempDir({ prefix: "qino-wp-layout-" }) + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  const core = app.stores.add(import.meta.resolve("../../../module/store.json"));
  for (const mod of extraCore) core.add(mod);
  const wp = app.stores.add(import.meta.resolve("../../store.json")).add(NAME);
  for (const mod of extraWp) wp.add(mod);
  await app.init();
  const cm = cms(app);
  const ctx = await testContext({ app: { db: app.db, modules: app.modules } });
  const root = await cm.node(1);
  await root.set("module", NAME);
  if (!(await cm.node(5)).exists()) await root.createChild({ id: 5, module: NAME, visible: false });
  const page = await root.createChild({ module: NAME });
  await page.title("en", "About & Team");
  cmsCtx(ctx).mainNode = page;
  const render = (target = page) => requestStorage.run(ctx, () => {
    cmsCtx(ctx).mainNode = target;
    return layout.node.render(target, { ctx });
  });
  const close = async () => {
    await new Promise((r) => setTimeout(r, 75));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  };
  return { app, cm, ctx, root, page, render, close };
}

test("cms.layout.wp.1: shell, multi-level nav, shared slots, container/sidebar overrides and u2 pin", async () => {
  const f = await fixture();
  try {
    await requestStorage.run(f.ctx, async () => {
      await f.app.settings.identity.name("Alpine Club");
      await f.app.settings.identity.description("Since 1924");

      // Build 3-level navigation tree
      const lvl2 = await f.page.createChild({ module: NAME });
      await lvl2.title("en", "Sections");
      const lvl3 = await lvl2.createChild({ module: NAME });
      await lvl3.title("en", "Youth Gymnastics");

      const out = await f.render(lvl3);
      assertStringIncludes(out, 'class="wp-layout"');
      assertStringIncludes(out, 'data-container="normal"');
      assertStringIncludes(out, 'data-sidebar="none"');
      assertStringIncludes(out, 'data-sticky="0"');
      assertStringIncludes(out, 'data-tagline="0"');
      assertStringIncludes(out, 'data-foot-cols="auto"');
      assertStringIncludes(out, ">Alpine Club</span>");
      assertStringIncludes(out, "Since 1924");
      assertStringIncludes(out, 'id="head-nav" popover');
      assertStringIncludes(out, "Youth Gymnastics");
      assertStringIncludes(out, "cmsHasSub");
      assertStringIncludes(out, "<h1>Youth Gymnastics</h1>");
      assertStringIncludes(out, `© ${new Date().getFullYear()} Alpine Club`);

      // Shared slots live on global layout page
      const global = await f.cm.layoutPage(NAME);
      assertEquals((await global.cont("nav")).module?.name, "cms.cont.nav");
      assertEquals((await global.cont("lang")).module?.name, "cms.cont.lang.choose");
      assertEquals((await global.cont("sidebar")).module?.name, "cms.cont.flexible");
      assertEquals((await global.cont("foot")).module?.name, "cms.cont.flexible");

      // Site-wide defaults + per-page overrides
      await global.settings.sidebar("right");
      await global.settings.container("narrow");
      await global.settings.stickyHeader(true);
      await global.settings.showTagline(true);
      await global.settings.footerColumns("3");

      const siteDefaults = await f.render(f.page);
      assertStringIncludes(siteDefaults, 'data-container="narrow"');
      assertStringIncludes(siteDefaults, 'data-sidebar="right"');
      assertStringIncludes(siteDefaults, 'data-sticky="1"');
      assertStringIncludes(siteDefaults, 'data-tagline="1"');
      assertStringIncludes(siteDefaults, 'data-foot-cols="3"');

      // Override only on lvl3 (e.g., full-width landing page without sidebar)
      await lvl3.settings.container("full");
      await lvl3.settings.sidebar("none");
      const overridden = await f.render(lvl3);
      assertStringIncludes(overridden, 'data-container="full"');
      assertStringIncludes(overridden, 'data-sidebar="none"');

      // Shared sidebar content appears across pages using the layout
      const sideBlock = await (await global.cont("sidebar")).createCont({ module: "cms.cont.text" });
      await sideBlock.text("main", "en", "<p>Shared Contact Box</p>");
      assertStringIncludes(await f.render(f.page), "Shared Contact Box");

      // Shared footer column content appears across pages
      const footCol = await (await global.cont("foot")).createCont({ module: "cms.cont.text" });
      await footCol.text("main", "en", "<p>Footer Address</p>");
      assertStringIncludes(await f.render(f.page), "Footer Address");

      // u2 pinning and site template override/fallback
      const pinned = () => f.ctx.res.html.importMap.get("@u2/")!;
      assert(pinned().endsWith("@1.6.0/"));
      await global.settings.u2Version("qino");
      f.ctx.res.html.importMap.delete("@u2/");
      await f.render(f.page);
      assertEquals(pinned(), u2Root);

      const tpl = moduleTemplate(f.page.module!);
      await tpl.create("/* custom */");
      await fs.write(tpl.file, "<div id=custom></div>");
      assertEquals(await f.render(f.page), '<div id="custom"></div>');
      await fs.remove(tpl.file);
      assertStringIncludes(await f.render(f.page), 'class="wp-layout"');
      assertEquals(await stat(tpl.file).catch(() => null), null);
    });
  } finally {
    await f.close();
  }
});

test("cms.layout.wp.1: multi-tenant isolation keeps identity and layout settings separate", async () => {
  const a = await fixture();
  const b = await fixture();
  try {
    await a.app.settings.identity.name("Site One");
    await b.app.settings.identity.name("Site Two");
    await (await a.cm.layoutPage(NAME)).settings.sidebar("left");
    await (await b.cm.layoutPage(NAME)).settings.sidebar("right");

    const htmlA = await a.render();
    const htmlB = await b.render();
    assertStringIncludes(htmlA, ">Site One</span>");
    assertStringIncludes(htmlA, 'data-sidebar="left"');
    assert(!htmlA.includes("Site Two"));
    assertStringIncludes(htmlB, ">Site Two</span>");
    assertStringIncludes(htmlB, 'data-sidebar="right"');
    assert(!htmlB.includes("Site One"));
  } finally {
    await a.close();
    await b.close();
  }
});

test("cms.layout.wp.1: integrates with wp.customizer (--width) and wp.import (alignwide/alignfull)", async () => {
  const f = await fixture(["wp.customizer", "wp.import"]);
  try {
    await f.app.settings.core.url("https://example.test/");
    await f.app.settings["wp.customizer"].primary("#1a5f3a");
    await f.app.settings["wp.customizer"].width("72rem");

    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Demo</title><link>https://old.example</link>
<item>
  <title>Hero Page</title>
  <link>https://old.example/hero/</link>
  <wp:post_id>10</wp:post_id>
  <wp:post_name>hero</wp:post_name>
  <wp:post_type>page</wp:post_type>
  <wp:status>publish</wp:status>
  <content:encoded><![CDATA[<!-- wp:group {"align":"full"} -->
<div class="wp-block-group"><p>Full banner</p></div>
<!-- /wp:group -->
<!-- wp:image {"align":"wide"} -->
<figure class="wp-block-image"><p>Wide figure</p></figure>
<!-- /wp:image -->]]></content:encoded>
</item></channel></rss>`;

    await importWxr(f.app, wxr, { parentPageId: 1, lang: "en" });
    const res = await f.app.fetch(new Request("https://example.test/en/hero"));
    assertEquals(res.status, 200);
    const html = await res.text();
    assertStringIncludes(html, "--width:72rem");
    assertStringIncludes(html, "--color:#1a5f3a");
    assertStringIncludes(html, "alignfull");
    assertStringIncludes(html, "alignwide");
    assertStringIncludes(html, 'class="wp-layout"');
  } finally {
    await f.close();
  }
});

test("cms.layout.wp.1: design detector parses Astra/WP HTML, Astra JSON, theme.json and blocks private URLs", async () => {
  // Astra HTML with CSS variables, body classes, logo, and Google Font (mapped to safe local serif stack)
  const astraHtml = `<!doctype html><html><head>
    <title>Bistro Seegarten – Murten</title>
    <style>
      :root {
        --ast-global-color-0: #125650;
        --ast-global-color-1: #ac462e;
        --ast-global-color-3: #1f2933;
        --ast-global-color-5: #fffaf0;
      }
      body { font-family: 'Playfair Display', serif; }
      .ast-container { max-width: 1200px; }
    </style>
  </head><body class="ast-right-sidebar ast-narrow-container">
    <a class="custom-logo-link" href="/"><img class="custom-logo" src="/wp-content/uploads/logo.png" alt="Logo"></a>
  </body></html>`;

  const fromHtml = extractDesignFromHtml(astraHtml, "https://bistro.example/");
  assertEquals(fromHtml.primary, "#125650");
  assertEquals(fromHtml.accent, "#ac462e");
  assertEquals(fromHtml.fg, "#1f2933");
  assertEquals(fromHtml.bg, "#fffaf0");
  assertEquals(fromHtml.width, "75rem");
  assertEquals(fromHtml.sidebar, "right");
  assertEquals(fromHtml.container, "narrow");
  assertEquals(fromHtml.logoUrl, "https://bistro.example/wp-content/uploads/logo.png");
  assert(fromHtml.font?.includes("serif") && !fromHtml.font.includes("Playfair"));

  // Astra Customizer JSON export
  const fromAstraJson = extractDesignFromJson(JSON.stringify({
    "customizer-settings": {
      "theme-color": "#1a5f3a",
      "link-h-color": "#13462b",
      "text-color": "var(--ast-global-color-3)",
      "global-color-palette": { palette: ["#1a5f3a", "#13462b", "#111111", "#333333", "#f7f7f7", "#ffffff"] },
      "site-content-width": 1120,
      "site-sidebar-layout": "left-sidebar",
      "ast-site-content-layout": "full-width-container",
    },
  }));
  assertEquals(fromAstraJson.primary, "#1a5f3a");
  assertEquals(fromAstraJson.accent, "#13462b");
  assertEquals(fromAstraJson.fg, "#333333");
  assertEquals(fromAstraJson.bg, "#ffffff");
  assertEquals(fromAstraJson.width, "70rem");
  assertEquals(fromAstraJson.sidebar, "left");
  assertEquals(fromAstraJson.container, "full");

  // WordPress theme.json
  const fromThemeJson = extractDesignFromJson(JSON.stringify({
    settings: {
      color: {
        palette: [
          { slug: "primary", color: "#2563eb" },
          { slug: "base", color: "#fafafa" },
          { slug: "contrast", color: "#111" },
        ],
      },
      layout: { contentSize: "1024px" },
    },
  }));
  assertEquals(fromThemeJson.primary, "#2563eb");
  assertEquals(fromThemeJson.bg, "#fafafa");
  assertEquals(fromThemeJson.fg, "#111111");
  assertEquals(fromThemeJson.width, "64rem");

  // applyDesign stores values in native Qino places (no duplicate storage)
  const f = await fixture(["wp.customizer"]);
  try {
    const applied = await applyDesign(f.app, fromAstraJson);
    assert(applied.includes("primary"));
    assert(applied.includes("sidebar:left"));
    assertEquals(await f.app.settings["wp.customizer"].primary, "#1a5f3a");
    assertEquals(await f.app.settings.identity.brand.primaryColor, "#1a5f3a");
    assertEquals((await f.cm.layoutPage(NAME)).settings.sidebar(), "left");
    assertEquals((await f.cm.layoutPage(NAME)).settings.container(), "full");
  } finally {
    await f.close();
  }

  // safeFetch blocks loopback / private IPs
  await assertRejects(() => fetchDesignFromUrl("http://127.0.0.1/"), Error, "SSRF blocked");
});

test("cms.layout.wp.1: codefiles API enforces layout ADMIN and Customizer exposes Astra section order", async () => {
  const f = await fixture(["wp.customizer", "cms.backend.config.wp_customizer"]);
  try {
    await f.app.settings.core.url("https://example.test/");
    const customizerMod = await import("../../cms.backend.config.wp_customizer/plugin.ts");
    const apiMod = await import("../api.ts");

    // Non-superuser (no ADMIN on layoutPage) is denied
    const normalId = Number(await f.app.db.table("usr").insert({ username: "editor@example.test", active: true, superuser: false }));
    await runAs(f.app, normalId, "test", async () => {
      await assertRejects(() => invoke(apiMod.api, "GET", `/node/${f.page.id}/codefiles/css`, {}), AccessError);
      const layout = await f.cm.layoutPage(NAME);
      const before = [layout.settings.sidebar(), layout.settings.container()];
      const design = { "customizer-settings": { "site-sidebar-layout": "right-sidebar", "ast-site-content-layout": "full-width-container" } };
      await customizerMod.cms.node.render((await f.cm.nodeByModule("cms.backend.config.wp_customizer"))!, {
        ctx: getCtx(), vars: { import_design: "1", design_json: JSON.stringify(design) },
      });
      assertEquals([layout.settings.sidebar(), layout.settings.container()], before);
    });

    // Superuser (ADMIN on layoutPage) can read/write shared CSS and use Customizer with WordPress/Astra sections
    const adminId = Number(await f.app.db.table("usr").insert({ username: "owner@example.test", active: true, superuser: true }));
    await runAs(f.app, adminId, "test", async () => {
      const initial = await invoke(apiMod.api, "GET", `/node/${f.page.id}/codefiles/css`, {}) as { content: string };
      assertStringIncludes(initial.content, "Site styles");
      const rendered = await invoke(apiMod.api, "PUT", `/node/${f.page.id}/codefiles/css`, { content: "/* updated */" }) as string;
      assertStringIncludes(rendered, 'class="wp-layout"');
      assertEquals((await invoke(apiMod.api, "GET", `/node/${f.page.id}/codefiles/css`, {}) as { content: string }).content, "/* updated */");

      const ctx = getCtx();
      const backendNode = (await f.cm.nodeByModule("cms.backend.config.wp_customizer")) ?? f.page;
      const renderedHtml = String(await customizerMod.cms.node.render(backendNode, { ctx }));
      const labels = ["Site Identity", "Header", "Colors", "Typography", "Container", "Sidebar", "Footer"];
      let last = -1;
      for (const label of labels) {
        const idx = renderedHtml.indexOf(label);
        assert(idx > last, `Expected section "${label}" after previous section`);
        last = idx;
      }

      // Saving through Customizer updates identity, wp.customizer, and cms.layout.wp.1 directly
      await customizerMod.cms.node.render(backendNode, {
        ctx,
        vars: {
          save_customizer: "1",
          preset: "none",
          site_name: "Turnverein",
          site_tagline: "Aktiv seit 1912",
          primary: "#1a5f3a",
          width: "74rem",
          wp_container: "narrow",
          wp_sidebar: "right",
          wp_sticky_header: "1",
          wp_show_tagline: "1",
          wp_foot_cols: "3",
        },
      });
    });

    assertEquals(await f.app.settings.identity.name, "Turnverein");
    assertEquals(await f.app.settings.identity.description, "Aktiv seit 1912");
    assertEquals(await f.app.settings["wp.customizer"].primary, "#1a5f3a");
    assertEquals(await f.app.settings["wp.customizer"].width, "74rem");
    const global = await f.cm.layoutPage(NAME);
    assertEquals(global.settings.container(), "narrow");
    assertEquals(global.settings.sidebar(), "right");
    assertEquals(global.settings.stickyHeader(), true);
    assertEquals(global.settings.showTagline(), true);
    assertEquals(global.settings.footerColumns(), "3");
  } finally {
    await f.close();
  }
});

test("cms.layout.wp.1: wp.import offers layout as opt-in choice and respects per-page hidden-title meta", async () => {
  const f = await fixture(["wp.import", "cms.backend.cms.wp_import"], ["cms.layout.standard.2"]);
  try {
    await f.app.settings.core.url("https://example.test/");
    // Reset root back to standard.2 so we verify cms.layout.wp.1 is NOT applied by default
    await f.root.set("module", "cms.layout.standard.2");

    // Backend import form renders unchecked checkbox when cms.layout.wp.1 is linked
    const importMod = await import("../../cms.backend.cms.wp_import/plugin.ts");
    const reader = Number(await f.app.db.table("usr").insert({ username: "reader", active: true }));
    await runAs(f.app, reader, "test", async () => {
      const node = (await f.cm.nodeByModule("cms.backend.cms.wp_import"))!;
      const vars = { run_import: "1", xml: "<rss><channel></channel></rss>", replace_site: "1", use_wp_layout: "1" };
      await assertRejects(() => importMod.cms.node.render(node, { ctx: getCtx(), vars }), AccessError);
    });
    const adminId = Number(await f.app.db.table("usr").insert({ username: "importer@example.test", active: true, superuser: true }));
    await runAs(f.app, adminId, "test", async () => {
      const ctx = getCtx();
      const backendNode = (await f.cm.nodeByModule("cms.backend.cms.wp_import")) ?? f.page;
      const formHtml = String(await importMod.cms.node.render(backendNode, { ctx }));
      assertStringIncludes(formHtml, 'name=use_wp_layout value=1>');
      assert(!formHtml.includes("name=use_wp_layout value=1 checked"));
    });

    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Demo</title><link>https://old.example</link>
<item>
  <title>Default Title Page</title>
  <link>https://old.example/default-title/</link>
  <wp:post_id>21</wp:post_id>
  <wp:post_name>default-title</wp:post_name>
  <wp:post_type>page</wp:post_type>
  <wp:status>publish</wp:status>
  <content:encoded><![CDATA[<p>Visible heading</p>]]></content:encoded>
</item>
<item>
  <title>Hidden Title Page</title>
  <link>https://old.example/hidden-title/</link>
  <wp:post_id>22</wp:post_id>
  <wp:post_name>hidden-title</wp:post_name>
  <wp:post_type>page</wp:post_type>
  <wp:status>publish</wp:status>
  <content:encoded><![CDATA[<h2>Custom Hero</h2>]]></content:encoded>
  <wp:postmeta><wp:meta_key>site-post-title</wp:meta_key><wp:meta_value>disabled</wp:meta_value></wp:postmeta>
</item></channel></rss>`;

    // Default import: keeps root's existing layout
    await importWxr(f.app, wxr, { parentPageId: 1, lang: "en" });
    const resDefault = await f.app.fetch(new Request("https://example.test/en/default-title"));
    assertEquals(resDefault.status, 200);
    const htmlDefault = await resDefault.text();
    assert(!htmlDefault.includes('class="wp-layout"'));
    assertStringIncludes(htmlDefault, "<h1>Default Title Page</h1>");

    const resHidden = await f.app.fetch(new Request("https://example.test/en/hidden-title"));
    assertEquals(resHidden.status, 200);
    const htmlHidden = await resHidden.text();
    assert(!htmlHidden.includes("<h1>Hidden Title Page</h1>"));
    assertStringIncludes(htmlHidden, "<h2>Custom Hero</h2>");

    // Opt-in import with layout: "cms.layout.wp.1" + replaceSite: switches root and imported pages
    const wxr2 = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel><title>Demo 2</title><link>https://old2.example</link>
<item>
  <title>Default Title Page</title>
  <wp:post_id>30</wp:post_id>
  <wp:post_type>page</wp:post_type>
  <wp:status>publish</wp:status>
</item>
<item>
  <title><![CDATA[WP &amp; Layout]]></title>
  <link>https://old2.example/wp-page/</link>
  <wp:post_id>31</wp:post_id>
  <wp:post_name>wp-page</wp:post_name>
  <wp:post_type>page</wp:post_type>
  <wp:status>publish</wp:status>
  <content:encoded><![CDATA[<p>With WP layout</p>]]></content:encoded>
</item></channel></rss>`;
    await importWxr(f.app, wxr2, { parentPageId: 1, lang: "en", replaceSite: true, layout: NAME });
    const resWp = await f.app.fetch(new Request("https://example.test/en/wp-page"));
    assertEquals(resWp.status, 200);
    const htmlWp = await resWp.text();
    assertStringIncludes(htmlWp, '<h1>WP &amp; Layout</h1>');
    const reused = await f.app.fetch(new Request("https://example.test/en/default-title"));
    const reusedHtml = await reused.text();
    assertStringIncludes(reusedHtml, 'class="wp-layout"');
    assertStringIncludes(reusedHtml, "Visible heading");
    assertStringIncludes(htmlWp, 'class="wp-layout"');
    assertStringIncludes(htmlWp, 'class="u2-width u2-flex -bar"');
    assertEquals((await f.cm.node(1)).vs.module, NAME);
  } finally {
    await f.close();
  }
});

test("cms.layout.wp.1: distinguish site defaults from narrow blocks and unrelated color rules", () => {
  const source = `<style>
    :root { --ast-normal-container-width: 1152px; --ast-global-color-0: #257;
      --ast-global-color-4: #fff; --ast-global-color-5: #eee;
      --wp--style--global--content-size: var(--content); --content: 1152px }
    .narrow { --content: 750px }
    .banner a { color: #fff }
    a { color: #162 }
    body, button, input { font-family: BlinkMacSystemFont, "Segoe UI", sans-serif }
  </style><body class="ast-plain-container"></body>`;
  const design = extractDesignFromHtml(source, "https://example.test");
  assertEquals(design.width, "72rem");
  assertEquals(design.primary, "#116622");
  assertEquals(design.bg, "#ffffff");
  assert(design.font?.endsWith("sans-serif"));
  const boxed = extractDesignFromHtml(source.replace("ast-plain", "ast-separate"), "https://example.test");
  assertEquals(boxed.bg, "#eeeeee");
  const direct = extractDesignFromHtml(`<style>body { font-family: "Unknown", sans-serif; color: #678 }
    .cta a { color: #aaa } a { color: #234 }</style>`, "https://example.test");
  assertEquals(direct.font, "system-ui, -apple-system, sans-serif");
  assertEquals(direct.fg, "#667788");
  assertEquals(direct.primary, "#223344");
});

test("WordPress home page: sidebar text, dynamic widgets, menu links and the post layout hint", () => {
  const design = extractDesignFromHtml(`
    <style>:root { --ast-narrow-container-width: 740px }</style>
    <body class="wp-theme-astra right-sidebar"><nav><a href="/books/red/">Red</a>
      <a href="https://other.test/secret/">Elsewhere</a></nav>
    <aside id="secondary">
      <section class="widget widget_text"><h3 class="widget-title">A &amp; B</h3>
        <div class="textwidget"><p>First<br>Second</p><p><strong>Third</strong></p></div></section>
      <section class="widget widget_search"><h2 class="widget-title">Find</h2><form>Search</form></section>
      <section class="widget widget_recent_entries"><ul><li>Do not freeze this list</li></ul></section>
      <section class="widget widget_custom_html"><script>bad()</script>Do not copy</section>
    </aside><footer><div class="widget widget_text">Footer</div></footer></body>`, "https://old.test");
  assertEquals(design.narrowPosts, true);
  assertEquals([...design.menuLinks!], ["https://old.test/books/red/"]);
  assertEquals(design.widgets, [
    { kind: "text", title: "A & B", text: "First\nSecond\nThird" },
    { kind: "search", title: "Find", text: "" },
    { kind: "recent_entries", title: "", text: "" },
    { kind: "custom_html", title: "", text: "" },
  ]);
});

test("WordPress blog home requires both body classes, not a separate posts page", () => {
  const detect = (classes: string) => extractDesignFromHtml(`<body class="${classes}"></body>`, "https://old.test/").blogHome;
  assertEquals(detect("blog home"), true);
  assert(!detect("home page"));
  assert(!detect("blog"));
});

test("WordPress upload rejects unrelated and truncated XML before changing the site and explains a repeat", async () => {
  const f = await fixture(["wp.import", "cms.backend.cms.wp_import"], ["cms.layout.standard.2"]);
  try {
    await f.app.settings.core.url("https://example.test/");
    const admin = Number(await f.app.db.table("usr").insert({ username: "owner", active: true, superuser: true }));
    const node = (await f.cm.nodeByModule("cms.backend.cms.wp_import"))!;
    const { cms: backend } = await import("../../cms.backend.cms.wp_import/plugin.ts");
    await runAs(f.app, admin, "test", async () => {
      const upload = async (xml: string) => String(await backend.node.render(node, { ctx: getCtx(), vars: { run_import: "1", xml, replace_site: "1", use_wp_layout: "1" } }));
      const body = "<rss><channel><item><title>Notes</title><wp:post_id>41</wp:post_id><wp:status>publish</wp:status></item>";
      for (const bad of ["<urlset/>", "<rss><channel></channel></rss>", body]) {
        assertStringIncludes(await upload(bad), "Nothing was imported");
      }
      assertEquals(Number(await f.app.db.one`SELECT count(*) FROM wp_import_map`), 0);
      const xml = body + "</channel></rss>";
      assertStringIncludes(await upload(xml), "Check the home page");
      assertStringIncludes(await upload(xml), "Previously imported pages: 1");
    });
  } finally {
    await f.close();
  }
});

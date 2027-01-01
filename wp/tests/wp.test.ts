import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { App, fs, getCtx, requestStorage, runAs, sql } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { setTransport } from "@qino/qino/messaging.email";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { cms as menuBlock } from "../cms.cont.wp.menu/plugin.ts";
import { ensureReusableBlock } from "../cms.cont.wp.reusable/plugin.ts";
import { cms as taxonomyPage } from "../cms.backend.cms.wp_taxonomy/plugin.ts";
import { cms as postsBlock } from "../cms.backend.cms.wp_posts/plugin.ts";
import { createJsonSnapshot } from "../cms.backend.system.wp_backup/plugin.ts";
import { expand, matches, validate } from "../wp.acf/fields.ts";
import { fromMeta, serialize, toMeta, unserialize } from "../wp.acf/meta.ts";
import { taxonomySlug } from "../wp.acf/pub/rules.mjs";
import { definitions, getPageFields, importDefinitions, setPageFields } from "../wp.acf/mod.ts";
import { exportAcfWxr } from "../wp.import/acf.ts";
import { builderShortcodes, cf7Fields, classicHtml, elementorHtml, exportPagesJson, importWxr, parseWxr } from "../wp.import/mod.ts";
import { listFiles, upsertFileMeta } from "../wp.media/mod.ts";
import { setPagePassword } from "../wp.password/mod.ts";
import { cms as registerPage } from "../cms.cont.wp.register/plugin.ts";
import { submitComment } from "../wp.comments/mod.ts";
import { assignTerm, ensureTerm, relatedPageIds, termsOfPage } from "../wp.taxonomy/mod.ts";
import { sanitizeWebhookData } from "../wp.webhooks/plugin.ts";
import { signPayload } from "../wp.webhooks/mod.ts";
import { createPreviewToken, publicAuthorName, upsertPageMeta } from "../wp.workflow/mod.ts";

import type { Ctx } from "@qino/qino";
import type { Order } from "@qino/qino/cms.shop";

const CORE_MODS = [
  "cms",
  "cms.backend",
  "cms.cont.flexible",
  "cms.cont.text",
  "cms.image",
  "cms.layout.standard.2",
  "cms.seo",
  "auth",
  "identity",
  "seo",
  "u2",
];

async function withWpApp(wpMods: string[], fn: (app: App) => Promise<void>, shopMods: string[] = [], coreMods: string[] = []): Promise<void> {
  const dir = await fs.tempDir({ prefix: "qino-wp-test-" });
  const app = new App({ dir, db: "sqlite::memory:" });
  app.stores.add(new URL("../../module/store.json", import.meta.url));
  const wpStore = app.stores.add(new URL("../store.json", import.meta.url));
  for (const m of [...CORE_MODS, ...coreMods]) app.modules.add(new URL(`../../module/${m}/plugin.ts`, import.meta.url));
  for (const m of wpMods) wpStore.add(m);
  if (shopMods.length) {
    app.stores.add(new URL("../../fin/store.json", import.meta.url));
    const shopStore = app.stores.add(new URL("../../shop/store.json", import.meta.url));
    for (const m of shopMods) shopStore.add(m);
  }
  try {
    // Deno carries the request of an earlier test over through import(): start without one
    await requestStorage.run(undefined as never, async () => {
      await app.init();
      await fn(app);
    });
  } finally {
    await new Promise((r) => setTimeout(r, 75));
    await app.db.flush();
    for (const mod of app.modules.linked().toReversed()) {
      if (mod.name !== "core") app.modules.unlink(mod.name);
    }
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

test("wp store: starter.wp boots cleanly with all CMS modules", async () => {
  await withWpApp(["starter.wp"], async (app) => {
    const names = app.modules.linked().map((m) => m.name);
    assert(names.includes("starter.wp"));
    assert(names.includes("wp.seo"));
    assert(names.includes("wp.redirects"));
    assert(names.includes("wp.taxonomy"));
    assert(names.includes("wp.workflow"));
    assert(names.includes("wp.consent"));
    assert(names.includes("wp.password"));
    assert(names.includes("wp.maintenance"));
    assert(names.includes("wp.media"));
    assert(names.includes("wp.webhooks"));
    assert(names.includes("wp.import"));
    assert(names.includes("wp.backend_ux"));
    assert(names.includes("cms.cont.wp.breadcrumb"));
    assert(names.includes("cms.cont.wp.menu"));
    assert(names.includes("cms.cont.wp.reusable"));
    assert(names.includes("wp.adminbar"));
    assert(names.includes("wp.customizer"));
    assert(names.includes("wp.comments"));
    assert(names.includes("wp.acf"));
    assert(names.includes("cms.cont.wp.blog"));
    assert(names.includes("cms.cont.wp.comments"));
    assert(names.includes("cms.cont.wp.author"));
    assert(names.includes("cms.cont.wp.acf"));
    assert(names.includes("cms.cont.wp.reactions"));
    assert(names.includes("cms.backend.cms.wp_posts"));
    assert(names.includes("cms.backend.cms.wp_seo_audit"));
    assert(names.includes("cms.backend.cms.wp_translations"));
    assert(names.includes("cms.backend.cms.wp_comments"));
    assert(names.includes("cms.backend.cms.wp_acf"));
    assert(names.includes("cms.backend.config.wp_customizer"));
  });
});

test("wp.seo: canonical, OpenGraph, Organization JSON-LD, robots.txt, and custom head", async () => {
  await withWpApp(["wp.seo"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings.identity.name("Example Corp");
    await app.settings.identity.organization.name("Example Corp");
    await app.settings["wp.seo"].robotsExtra("Disallow: /private/");
    await app.settings["wp.seo"].headHtml('<meta name="verify" content="abc123">');

    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "About Us");

    const pageRes = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    assertEquals(pageRes.status, 200);
    const html = await pageRes.text();
    assert(/rel=["']?canonical["']?/.test(html));
    assertEquals((html.match(/rel=["']?canonical["']?/gi) ?? []).length, 1);
    assertStringIncludes(html, 'property="og:url"');
    assertStringIncludes(html, 'property="og:type"');
    assertStringIncludes(html, '"@type":"Organization"');
    assertStringIncludes(html, 'name="verify" content="abc123"');

    const robotsRes = await app.fetch(new Request("https://example.test/robots.txt"));
    assertEquals(robotsRes.status, 200);
    assertStringIncludes(await robotsRes.text(), "Disallow: /private/");
  });
});

test("wp.seo: the announced search address is the one the search block reads", async () => {
  await withWpApp(["wp.seo"], async (app) => {
    await app.modules.install(new URL("../../module/cms.cont.search/plugin.ts", import.meta.url).href, "cms.cont.search");
    await app.settings.identity.name("Example Corp");
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "Search");
    await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.search" });
    const html = await (await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`))).text();
    assertStringIncludes(html, "?cms_search={search_term_string}");
    assertStringIncludes(html, `name="cms_search"`);
  });
});

test("wp.media: a file is unused only when no table links to it", async () => {
  await withWpApp(["wp.media"], async (app) => {
    const file = async (name: string) => (await app.dbFiles.add(new File(["x" + name], name))).id;
    const [logo, loose] = [await file("logo.png"), await file("loose.png")];
    await app.db.table("identity_file").insert({ name: "logo", file_id: logo });
    await upsertFileMeta(app, loose, { alt: "Loose" }); // its metadata does not use it
    assertEquals((await listFiles(app, { unused: true })).map((f) => Number(f.id)), [loose]);
    assertEquals((await listFiles(app)).map((f) => Number(f.uses)), [0, 1]);
  });
});

test("wp_taxonomy: terms that are each other's parent stay listed", async () => {
  await withWpApp(["cms.backend.cms.wp_taxonomy"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const a = await ensureTerm(app, "category", "Alpha");
    const b = await ensureTerm(app, "category", "Beta", { parentId: a });
    await app.db.table("wp_term").update(a, { parent_id: b });
    const node = await cms(app).nodeByModule("cms.backend.cms.wp_taxonomy");
    const html = await runAs(app, 1, "test", async () => String(await taxonomyPage.node.render(node!, { ctx: getCtx() })));
    assertStringIncludes(html, `name=delete_term value="${a}"`);
    assertStringIncludes(html, `name=delete_term value="${b}"`);
  });
});

test("wp.register: the account comes with the confirmed address, and nobody learns who has one", async () => {
  await withWpApp(["cms.cont.wp.register"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const node = await (await (await cms(app).node(1)).cont("main")).createCont({ module: "cms.cont.wp.register" });
    const mails: unknown[] = [];
    setTransport(app, { send: (message) => (mails.push(message), Promise.resolve({ successful: true })) });
    const show = (vars = {}, query = {}) => runAs(app, 1, "test", async () =>
      String(await registerPage.node.render(node, { ctx: { user: null, req: { query } } as unknown as Ctx, vars })));
    const vars = { wp_register: "1", username: "New", email: "New@example.test", password: "long enough 1" };
    const count = () => app.db.one`SELECT COUNT(*) FROM usr WHERE username = ${"New"}`;
    assertStringIncludes(await show(vars), "unavailable"); // no mail, no proof
    await app.settings["messaging.email"].address("site@example.test");

    const out = await show(vars);
    assertStringIncludes(out, "confirmation link");
    for (let i = 0; i < 80 && !mails.length; i++) await new Promise((r) => setTimeout(r, 25));
    assertEquals([mails.length, Number(await count())], [1, 0]);
    const wp_register_token = JSON.stringify(mails[0]).match(/wp_register_token=([\w-]+)/)![1];
    assertStringIncludes(await show({}, { wp_register_token }), "name=confirm");
    assertEquals(Number(await count()), 0);
    assertStringIncludes(await show({ confirm: "1" }, { wp_register_token }), "variant=success");
    const made = await app.db.row`SELECT u.active, c.address FROM usr u JOIN usr_contact c ON c.usr_id = u.id WHERE u.username = ${"New"}`;
    assertEquals([!!made?.active, made?.address], [false, "new@example.test"]);
    assertStringIncludes(await show({ confirm: "1" }, { wp_register_token }), "no longer valid");

    assertStringIncludes(await show(vars), "username is taken");
    assertEquals(await show({ ...vars, username: "" }), out); // the address has an account: same answer, no mail
    await new Promise((r) => setTimeout(r, 400));
    assertEquals(mails.length, 1);
  });
});

test("wp.redirects: auto-301 on slug change, wildcard rule, and 404 log", async () => {
  await withWpApp(["wp.redirects"], async (app) => {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1 });
    await page.title("en", "Old Page");
    const oldUrl = await page.urlSeo("en");

    // Change slug -> should automatically insert into page_redirect
    await page.urlSet("en", { url: "en/new-page", custom: 1 });
    const redir = await app.db.row`SELECT redirect FROM page_redirect WHERE request = ${oldUrl}`;
    assertEquals(String(redir?.redirect), String(page.id));

    // Wildcard rule -> 302
    await app.db.table("wp_redirect_rule").insert({
      pattern: "legacy/*",
      target: "modern/$1",
      status: 302,
      is_regex: false,
      active: true,
      hits: 0,
      created: 1,
    });
    const ruleRes = await app.fetch(new Request("https://example.test/legacy/hello"));
    assertEquals(ruleRes.status, 302);
    assertEquals(ruleRes.headers.get("location"), "/modern/hello");

    // what the visitor's path put in never leaves the site
    await app.db.table("wp_redirect_rule").insert({ pattern: "old/*", target: "$1", status: 302, is_regex: false, active: true, hits: 0, created: 1 });
    const outward = await app.fetch(new Request("https://example.test/old/https://evil.test/x"));
    assertEquals(new URL(outward.headers.get("location")!, "https://example.test/").host, "example.test");

    // 404 logging (ensure public system/not-found exists so CMS keeps 404 status)
    const sys = await root.child("system", { access: 0 });
    await sys.child("not-found", { access: 1 });
    const notFound = await app.fetch(new Request("https://example.test/does-not-exist-xyz"));
    assertEquals(notFound.status, 404);
    await new Promise((r) => setTimeout(r, 30));
    const logged = await app.db.row`SELECT hits FROM wp_404_log WHERE path = ${"does-not-exist-xyz"}`;
    assertEquals(Number(logged?.hits), 1);

    // a 404 turned into a redirect replaces the one the path already had
    const { api } = await import("../wp.redirects/plugin.ts");
    await app.db.table("page_redirect").insert({ request: "does-not-exist-xyz", redirect: "1" });
    const id = Number(await app.db.one`SELECT id FROM wp_404_log WHERE path = ${"does-not-exist-xyz"}`);
    // deno-lint-ignore no-explicit-any
    assertEquals(await (api as any).log404.promote.post.execute({ id, redirect: String(page.id) }, { app }), { ok: true });
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"does-not-exist-xyz"}`, String(page.id));
  });
});

test("wp.seo, wp.customizer and darkmode leave pages outside the cms alone", async () => {
  await withWpApp(["wp.maintenance", "wp.seo", "wp.customizer", "cms.cont.wp.darkmode"], async (app) => {
    await app.settings["wp.seo"].headHtml("<meta name=mark>");
    await app.settings["wp.customizer"].primary("#123456");
    const load = async () => (await app.fetch(new Request("https://example.test/"))).text();
    const marks = (html: string) => ["name=mark", "#123456", "wp_color_scheme"].map((s) => html.includes(s));
    assertEquals(marks(await load()), [true, true, true]);
    await app.settings["wp.maintenance"].enabled(true);
    assertEquals(marks(await load()), [false, false, false]);
  });
});

test("wp.maintenance: returns 503 with Retry-After when enabled", async () => {
  await withWpApp(["wp.maintenance"], async (app) => {
    await app.settings["wp.maintenance"].enabled(true);
    await app.settings["wp.maintenance"].retryAfter(120);

    const res = await app.fetch(new Request("https://example.test/"));
    assertEquals(res.status, 503);
    assertEquals(res.headers.get("retry-after"), "120");
    assertStringIncludes(await res.text(), "Maintenance");

    // the login page stays reachable, its address starts with the language
    const status = async (path: string) => (await app.fetch(new Request(`https://example.test/${path}`))).status;
    const [lang] = app.languages.all;
    assertEquals(await status(`${lang}/system/login`) === 503, false);
    assertEquals(await status(`${lang}/about`), 503);
    assertEquals(await status("dbFile/1/logo.png") === 503, false, "its images too");
  });
});

test("wp.password: gates protected page with 401 prompt", async () => {
  await withWpApp(["wp.password"], async (app) => {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1 });
    await page.title("en", "Secret Page");
    await setPagePassword(app, page.id, "s3cret!", "Ask Tobias");

    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    assertEquals(res.status, 401);
    const body = await res.text();
    assertStringIncludes(body, "password protected");
    assertStringIncludes(body, "Ask Tobias");
  });
});

test("wp.workflow: shareable preview token grants read access to private draft", async () => {
  await withWpApp(["wp.workflow"], async (app) => {
    const root = await cms(app).node(1);
    const draft = await root.createChild({ access: 0 });
    await draft.title("en", "Private Draft");
    const slug = await draft.urlSeo("en");

    // Without token -> 401
    const denied = await app.fetch(new Request(`https://example.test/${slug}`));
    assertEquals(denied.status, 401);

    // With valid preview token -> 200
    const { token } = await createPreviewToken(app, draft.id);
    const allowed = await app.fetch(new Request(`https://example.test/${slug}?wp_preview=${token}`));
    assertEquals(allowed.status, 200);
    assertStringIncludes(await allowed.text(), "Private Draft");
  });
});

test("wp.taxonomy & wp.import: WXR import creates pages, terms, and related queries", async () => {
  await withWpApp(["wp.import", "wp.taxonomy"], async (app) => {
    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:excerpt="http://purl.org/rss/1.0/modules/excerpt/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <item>
    <title>First Post</title>
    <wp:post_name>first-post</wp:post_name>
    <wp:post_type>post</wp:post_type>
    <wp:status>publish</wp:status>
    <content:encoded><![CDATA[<p>Hello from WordPress</p>]]></content:encoded>
    <excerpt:encoded><![CDATA[Short summary]]></excerpt:encoded>
    <category domain="category" nicename="news"><![CDATA[News]]></category>
    <category domain="post_tag" nicename="qino"><![CDATA[Qino]]></category>
  </item>
  <item>
    <title>Second Post</title>
    <wp:post_name>second-post</wp:post_name>
    <wp:post_type>post</wp:post_type>
    <wp:status>draft</wp:status>
    <content:encoded><![CDATA[<p>Draft body</p>]]></content:encoded>
    <category domain="post_tag" nicename="qino"><![CDATA[Qino]]></category>
  </item>
</channel></rss>`;

    const parsed = parseWxr(wxr);
    assertEquals(parsed.length, 2);

    const res = await importWxr(app, wxr, { parentPageId: 1, lang: "en" });
    assertEquals(res.imported, 2);

    const [p1, p2] = res.pageIds;
    const p1Terms = await termsOfPage(app, p1);
    assertEquals(p1Terms.length, 2);

    const related = await relatedPageIds(app, p1);
    assertEquals(related, [p2]);

    const extra = await ensureTerm(app, "category", "Guides");
    await assignTerm(app, p2, extra);
    const exported = await exportPagesJson(app, "en");
    assert(exported.some((p) => p.id === p1 && p.title === "First Post"));
  });
});

test("wp.import: gmt dates are read as UTC, pubDate by its own offset", () => {
  const time = Date.UTC(2026, 0, 15, 10) / 1000;
  const [dated, published] = parseWxr(`<item><wp:post_date_gmt>2026-01-15 10:00:00</wp:post_date_gmt>
      <wp:comment><wp:comment_content>Hi</wp:comment_content><wp:comment_date_gmt>2026-01-15 10:00:00</wp:comment_date_gmt></wp:comment></item>
    <item><pubDate>Thu, 15 Jan 2026 11:00:00 +0100</pubDate></item>`);
  assertEquals([dated.pubDate, dated.comments[0].created, published.pubDate], [time, time, time]);
});

test("wp.import: site title, page titles in sections, the WordPress menu and Elementor layouts", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const elementor = JSON.stringify([{ elType: "section", elements: [{ elType: "column", elements: [
      { elType: "widget", widgetType: "heading", settings: { title: "Built with Elementor", header_size: "h2" } },
      { elType: "widget", widgetType: "button", settings: { text: "Ask now", link: { url: "https://example.test/ask" } } },
      { elType: "widget", widgetType: "unknown-widget", settings: { title: "dropped" } },
    ] }] }]);
    const item = (id: number, title: string, type: string, extra = "") => `<item><title>${title}</title>
      <wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>publish</wp:status>
      <wp:post_date_gmt>2026-01-15 10:00:00</wp:post_date_gmt>${extra}</item>`;
    const menuItem = (id: number, order: number, target: number) => item(id, "", "nav_menu_item", `<wp:menu_order>${order}</wp:menu_order>
      <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value><![CDATA[post_type]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value><![CDATA[${target}]]></wp:meta_value></wp:postmeta>`);
    const wxr = `<rss><channel><title>My WP Site</title>
      ${item(1, "About", "page", "<wp:post_name>about</wp:post_name><content:encoded><![CDATA[<p>About us</p>]]></content:encoded>")}
      ${item(2, "Offer", "page", `<wp:postmeta><wp:meta_key>_elementor_edit_mode</wp:meta_key><wp:meta_value><![CDATA[builder]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_elementor_data</wp:meta_key><wp:meta_value><![CDATA[${elementor}]]></wp:meta_value></wp:postmeta>`)}
      ${item(3, "Hidden", "page")}
      ${item(4, "News", "post", "<content:encoded><![CDATA[<p>Hello</p>]]></content:encoded>")}
      ${menuItem(10, 1, 2)}${menuItem(11, 2, 1)}
    </channel></rss>`;
    const existing = await (await cms(app).node(1)).createChild({ access: 1, visible: true });
    await existing.title("en", "About"); // the site's own page of that title, as a starter makes one
    await app.db.table("page_redirect").insert({ request: "", redirect: String(existing.id) }); // and the start page
    assertEquals(await existing.urlSeo("en"), "en/about");
    const { pageIds: [about, offer, hidden, post] } = await importWxr(app, wxr, { lang: "en", replaceSite: true });
    assertEquals(await app.settings.identity.name, "My WP Site");

    const html = async (id: number) => {
      const flex = await (await cms(app).node(id)).cont("main", "cms.cont.flexible");
      const [section] = await flex.conts();
      assertEquals(section.vs.module, "cms.cont.section");
      return String(await (await (await section.cont("main", "cms.cont.text")).text("main")).lang("en").get());
    };
    assertEquals(await html(about), "<h1>About</h1><p>About us</p>");
    assertStringIncludes(await html(post), '<h1>News</h1><p><time datetime="2026-01-15T10:00:00.000Z">');
    const offerHtml = await html(offer);
    assertStringIncludes(offerHtml, "<h2>Built with Elementor</h2>");
    assertStringIncludes(offerHtml, '<a class=btn href="https://example.test/ask">Ask now</a>');
    assert(!offerHtml.includes("dropped"));

    // the menu decides the navigation: listed pages visible in its order, the rest hidden
    const nodes = await Promise.all([about, offer, hidden].map((id) => cms(app).node(id)));
    assertEquals(nodes.map((n) => !!n.vs.visible), [true, true, false]);
    assertEquals(!!(await cms(app).node(existing.id)).vs.visible, false); // shown once: the imported one
    // which takes over its address and the redirects to it
    assertEquals(await (await cms(app).node(about)).urlSeo("en"), "en/about");
    assert((await existing.urlSeo("en")) !== "en/about");
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${""}`, String(about));
    const order = [...(await (await cms(app).node(1)).children({ type: "p" })).keys()].filter((id) => [about, offer].includes(Number(id))).map(Number);
    assertEquals(order, [offer, about]);
  });
});

test("wp.import: WooCommerce products into the shop, its pages onto the site's", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const meta = (pairs: Record<string, string>) => Object.entries(pairs)
      .map(([k, v]) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`).join("");
    const item = (id: number, title: string, type: string, extra = "", parent = 0) => `<item><title>${title}</title>
      <wp:post_id>${id}</wp:post_id><wp:post_parent>${parent}</wp:post_parent><wp:post_type>${type}</wp:post_type>
      <wp:status>publish</wp:status>${extra}</item>`;
    const wxr = `<rss><channel><title>Shop Site</title><link>https://old.test/wp</link>
      ${item(1, "Shop", "page", "<link>https://old.test/wp/shop/</link>")}
      ${item(2, "Cart", "page", "<content:encoded><![CDATA[<!-- wp:shortcode -->[woocommerce_cart]<!-- /wp:shortcode -->]]></content:encoded>")}
      ${item(3, "Mug", "product", `<link>https://old.test/wp/product/mug/</link><content:encoded><![CDATA[<p>Stoneware</p>]]></content:encoded>
        <category domain="product_type" nicename="simple"><![CDATA[simple]]></category>
        <category domain="product_cat" nicename="kitchen"><![CDATA[Kitchen]]></category>` +
        meta({ _regular_price: "15", _sale_price: "12", _price: "12", _sku: "MUG", _weight: "0.4", _height: "9.5" }))}
      ${item(4, "Shirt", "product", meta({ _price: "25" }))}
      ${item(5, "Shirt - Blue, L", "product_variation", meta({ attribute_pa_color: "Blue", attribute_size: "L", _price: "25" }), 4)}
      ${item(6, "Shirt - Red", "product_variation", meta({ _price: "27" }), 4)}
    </channel></rss>`;
    const shop = await (await cms(app).node(1)).createChild({ access: 1, visible: true });
    await shop.title("en", "Shop");
    const res = await importWxr(app, wxr, { lang: "en" });
    assertEquals([res.imported, res.products], [0, 2]); // "Shop" is the site's, the cart WooCommerce's own

    const list = await cms(app).nodeByModule("cms.cont.shop.category");
    assertEquals((await list!.page()).id, shop.id);
    const [mug, shirt] = [...(await list!.conts()).values()];
    assertEquals(String(await mug.title("en")), "Mug");
    assertEquals(String(await (await mug.text("main")).lang("en").get()), "<p>Stoneware</p>");
    const [row] = await app.db.query`SELECT price, sku, weight, height FROM shop_product WHERE id = ${mug.id}`;
    assertEquals([row.price, row.sku, row.weight, row.height].map(String), ["1200", "MUG", "400", "95"]);
    const variants = await app.db.query`SELECT id, price FROM shop_variant WHERE product_id = ${shirt.id} ORDER BY sort`;
    assertEquals(variants.map((v) => Number(v.price)), [2500, 2700]);
    const names = await Promise.all(variants.map(async (v) => String(await (await shirt.text(`variant_${v.id}`)).lang("en").get())));
    assertEquals(names, ["Blue, L", "Red"]);
    assertEquals((await termsOfPage(app, mug.id)).map((t) => [t.taxonomy, t.name]), [["product-cat", "Kitchen"]]);
    // the old address leads to it
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"product/mug/"}`, String(mug.id));
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"shop/"}`, String(shop.id));
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("wp.import: posts go to the posts page, the one page WordPress left empty", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.blog"], async (app) => {
    const item = (id: number, title: string, type: string, extra = "") => `<item><title>${title}</title>
      <wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>publish</wp:status>${extra}</item>`;
    const text = (html: string) => `<content:encoded><![CDATA[${html}]]></content:encoded>`;
    const wxr = `<rss><channel><title>Blog Site</title>
      ${item(1, "About", "page", text("<p>About us</p>"))}
      ${item(2, "News", "page")}
      ${item(3, "First", "post", "<wp:post_name>first</wp:post_name>" + text("<p>One</p>") +
        `<category domain="category" nicename="news"><![CDATA[News]]></category><category domain="language" nicename="en"><![CDATA[English]]></category>`)}
      ${item(4, "Second", "post", text("<p>Two</p>"))}
    </channel></rss>`;
    const { pageIds: [about, news, first, second] } = await importWxr(app, wxr, { lang: "en" });
    const list = await cms(app).nodeByModule("cms.cont.wp.blog");
    assertEquals((await list!.page()).id, news);
    for (const id of [first, second]) assertEquals(Number((await cms(app).node(id)).vs.basis), news);
    assertEquals(Number((await cms(app).node(about)).vs.basis), 1);
    assertEquals(await (await cms(app).node(first)).urlSeo("en"), "en/first");
    // Polylang's language is its bookkeeping, no term
    assertEquals((await termsOfPage(app, first)).map((t) => t.name), ["News"]);

    // a second import finds the blog
    const again = await importWxr(app, `<rss><channel>${item(5, "Third", "post", text("<p>Three</p>"))}</channel></rss>`, { lang: "en" });
    assertEquals(Number((await cms(app).node(again.pageIds[0])).vs.basis), news);
  });
});

test("wp.import: videos become video blocks, other embeds links, [caption] a figure", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
    const content = `<p>Intro</p>
<!-- wp:embed {"url":"${video}","type":"video","providerNameSlug":"youtube"} -->
<figure class="wp-block-embed"><div class="wp-block-embed__wrapper">${video}</div></figure>
<!-- /wp:embed -->
[caption id="attachment_1" width="300"]<img src="a.jpg" alt="A"> A sunset[/caption]
[embed]https://unknown.test/x[/embed]
<p>https://vimeo.com/123456789</p>`;
    const wxr = `<rss><channel><item><title>Media</title><wp:post_id>1</wp:post_id><wp:post_type>page</wp:post_type>
      <wp:status>publish</wp:status><content:encoded><![CDATA[${content}]]></content:encoded></item></channel></rss>`;
    const { pageIds: [id] } = await importWxr(app, wxr, { lang: "en" });
    const flex = await (await cms(app).node(id)).cont("main", "cms.cont.flexible");
    const blocks = await Promise.all([...(await flex.conts()).values()].map(async (section) => {
      const [block] = [...(await section.conts()).values()];
      return block.vs.module === "cms.cont.text" ? String(await (await block.text("main")).lang("en").get()) : String(block.settings.url());
    }));
    assertEquals(blocks, [
      "<h1>Media</h1><p>Intro</p>",
      video,
      '<figure><img src="a.jpg" alt="A"><figcaption>A sunset</figcaption></figure>',
      '<p><a href="https://unknown.test/x">https://unknown.test/x</a></p>',
      "https://vimeo.com/123456789",
    ]);
  });
});

test("wp.import: Polylang translations become the languages of one page", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,fr");
    const item = (id: number, title: string, lang: string, group: string, extra = "") => `<item><title>${title}</title>
      <link>https://old.test/${lang}/${id}/</link><wp:post_id>${id}</wp:post_id><wp:post_type>page</wp:post_type>
      <wp:status>publish</wp:status>${extra}
      <category domain="language" nicename="${lang}"><![CDATA[${lang}]]></category>
      <category domain="post_translations" nicename="${group}"><![CDATA[${group}]]></category></item>`;
    const text = (html: string) => `<content:encoded><![CDATA[${html}]]></content:encoded>`;
    const wxr = `<rss><channel><title>Bilingual</title><link>https://old.test</link>
      ${item(1, "Über uns", "de", "pll_a", "<wp:post_name>ueber-uns</wp:post_name>" + text("<p>Wir</p>"))}
      ${item(2, "À propos", "fr", "pll_a", "<wp:post_name>a-propos</wp:post_name>" + text("<p>Nous</p>"))}
      ${item(3, "Team", "de", "pll_b", "<wp:post_parent>1</wp:post_parent>" + text("<p>Alle</p>"))}
      ${item(4, "Équipe", "fr", "pll_b", "<wp:post_parent>2</wp:post_parent>" + text("<p>Tous</p>"))}
      ${item(5, "Only English", "en", "", text("<p>Hi</p>"))}
    </channel></rss>`;
    const res = await importWxr(app, wxr);
    assertEquals(res.imported, 3);
    const [about, team, other] = await Promise.all(res.pageIds.map((id) => cms(app).node(id)));
    assertEquals([String(await about.title("de")), String(await about.title("fr"))], ["Über uns", "À propos"]);
    assertEquals([await about.urlSeo("de"), await about.urlSeo("fr")], ["de/ueber-uns", "fr/a-propos"]);
    const [section] = [...(await (await about.cont("main", "cms.cont.flexible")).conts()).values()];
    const block = await (await section.cont("main", "cms.cont.text")).text("main");
    assertEquals([String(await block.lang("de").get()), String(await block.lang("fr").get())],
      ["<h1>Über uns</h1><p>Wir</p>", "<h1>À propos</h1><p>Nous</p>"]);
    assertEquals(Number(team.vs.basis), about.id); // the translated parent is the same page
    assertEquals(String(await team.title("fr")), "Équipe");
    assertEquals(String(await other.title("de")), "Only English"); // a language the site lacks: its default
    // both old addresses lead to the page
    assertEquals(await app.db.query`SELECT request FROM page_redirect WHERE redirect = ${String(about.id)} ORDER BY request`
      .then((rows) => rows.map((r) => r.request)), ["de/1/", "fr/2/"]);
  });
});

test("wp.backend_ux: /wp-admin and /wp-login.php lead to the backend", async () => {
  await withWpApp(["wp.backend_ux"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const backend = await (await cms(app).nodeByModule("cms.backend"))!.page();
    for (const path of ["wp-admin", "wp-admin/", "wp-login.php"]) {
      const res = await app.fetch(new Request(`https://example.test/${path}`));
      assertEquals(res.status, 301);
      assertEquals(new URL(res.headers.get("location")!).pathname, "/" + await backend.urlSeo(app.languages.def));
    }
  });
});

test("wp.import: Yoast titles, descriptions and noindex, not its templates", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const meta = (pairs: Record<string, string>) => Object.entries(pairs)
      .map(([k, v]) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`).join("");
    const item = (id: number, title: string, extra: string) => `<item><title>${title}</title><wp:post_id>${id}</wp:post_id>
      <wp:post_type>page</wp:post_type><wp:status>publish</wp:status><content:encoded><![CDATA[<p>x</p>]]></content:encoded>${extra}</item>`;
    const wxr = `<rss><channel>
      ${item(1, "Offer", meta({ _yoast_wpseo_title: "Best offer in town", _yoast_wpseo_metadesc: "All you need.", "_yoast_wpseo_opengraph-title": "Look!" }))}
      ${item(2, "Thanks", meta({ _yoast_wpseo_title: "%%title%% %%sep%% %%sitename%%", "_yoast_wpseo_meta-robots-noindex": "1" }))}
    </channel></rss>`;
    const { pageIds: [offer, thanks] } = await importWxr(app, wxr, { lang: "en" });
    const text = async (id: number, name: string) => {
      const texts = await (await cms(app).node(id)).texts();
      return texts.has(name) ? String(await texts.get(name)!.lang("en").get()) : undefined;
    };
    assertEquals(await Promise.all(["_title", "_description", "_share_title"].map((n) => text(offer, n))), ["Best offer in town", "All you need.", "Look!"]);
    assertEquals(await text(thanks, "_title"), undefined);
    assertEquals([!!(await cms(app).node(offer)).vs.searchable, !!(await cms(app).node(thanks)).vs.searchable], [true, false]);
  });
});

test("wp.import: Contact Form 7 templates become form fields", () => {
  const { fields, submit } = cf7Fields(`<label> Your name
    [text* your-name autocomplete:name] </label>
<label> Your email [email* your-email autocomplete:email] </label>
<label> Topic [select topic "Offer" "Support"] </label>
<label> Your message (optional) [textarea your-message] </label>
[acceptance privacy] I accept the privacy policy [/acceptance]
[submit "Send now"]`);
  assertEquals(submit, "Send now");
  assertEquals(fields.map((f) => [f.name, f.type, f.required, f.label]), [
    ["name", "text", true, "Your name"],
    ["email", "email", true, "Your email"],
    ["topic", "select", false, "Topic"],
    ["message", "textarea", false, "Your message (optional)"],
    ["privacy", "checkbox", true, "I accept the privacy policy"],
  ]);
  assertEquals(fields[0].autocomplete, "name");
  assertEquals(fields[2].options, ["Offer", "Support"]);
});

test("wp.consent: the banner only where something waits for consent", async () => {
  await withWpApp(["wp.consent"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1 });
    await page.title("en", "Plain");
    const url = `https://example.test/${await page.urlSeo("en")}`;
    assert(!(await (await app.fetch(new Request(url))).text()).includes("<u2-cookiebanner"));

    let attr = 'data-wp-consent="analytics"';
    app.on("route", ({ ctx }) => { ctx.res.html.head += `<script type="text/plain" ${attr}>track()</script>`; });
    assertStringIncludes(await (await app.fetch(new Request(url))).text(), "<u2-cookiebanner");
    attr = "data-wp-consent";
    assertStringIncludes(await (await app.fetch(new Request(url))).text(), "<u2-cookiebanner");
    for (const [privacyUrl, shown] of [["javascript:alert(1)", false], ["/en/privacy", true]] as const) {
      await app.settings["wp.consent"].privacyUrl(privacyUrl);
      assertEquals((await (await app.fetch(new Request(url))).text()).includes("Privacy policy"), shown);
    }
  });
});

test("cms.backend.cms.wp_posts: lists a pinned, protected draft with its row actions and skips starter utility pages", async () => {
  await withWpApp(["cms.backend.cms.wp_posts", "wp.workflow", "wp.password"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const draft = await root.createChild({ access: 0 });
    await draft.title("en", "Secret draft");
    const util = await root.createChild({ name: "account", access: 1, visible: true, searchable: false });
    await util.title("en", "My account");
    await upsertPageMeta(app, draft.id, { sticky: true });
    await setPagePassword(app, draft.id, "pw");
    const backend = await root.createCont({ module: "cms.backend.cms.wp_posts" });
    const admin = Number(await app.db.table("usr").insert({ username: "owner@example.test", active: true, superuser: true }));
    const out = String(await runAs(app, admin, "test", async () => String(await backend.html())));
    for (const text of ["Secret draft", "Pinned", "Protected", "Publish", "Quick Edit", "Pending Review"]) assertStringIncludes(out, text);
    assert(!out.includes("My account"), "starter utility pages stay out of Posts & Pages");
    // pinning is no change of author
    await upsertPageMeta(app, draft.id, { authorId: admin + 1 });
    await runAs(app, admin, "test", async () => { await postsBlock.node.render(backend, { ctx: getCtx(), vars: { toggle_sticky: draft.id } }); });
    const meta = await app.db.row`SELECT author_id, sticky FROM wp_page_meta WHERE page_id = ${draft.id}`;
    assertEquals([Number(meta?.author_id), !!meta?.sticky], [admin + 1, false]);
  });
});

test("wp.import: posts show their WXR author and map author_id when userMapping is given", async () => {
  await withWpApp(["wp.import", "wp.workflow", "wp.taxonomy"], async (app) => {
    const uid = Number(await app.db.table("usr").insert({ username: "jane@example.test", active: true }));
    const wxr = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
      <wp:author><wp:author_id>4</wp:author_id><wp:author_login><![CDATA[jane]]></wp:author_login><wp:author_display_name><![CDATA[Jane Doe]]></wp:author_display_name></wp:author>
      <item>
        <title>Authored Post</title>
        <dc:creator><![CDATA[jane]]></dc:creator>
        <wp:post_id>9</wp:post_id>
        <wp:post_type>post</wp:post_type>
        <wp:status>publish</wp:status>
        <wp:post_date_gmt>2025-05-01 10:00:00</wp:post_date_gmt>
        <content:encoded><![CDATA[<p>Body</p>]]></content:encoded>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "en", userMapping: { "4": "jane@example.test" } });
    const page = await cms(app).node(res.pageIds[0]);
    const [section] = await (await page.cont("main", "cms.cont.flexible")).conts();
    const text = String(await (await (await section.cont("main", "cms.cont.text")).text("main")).lang("en").get());
    assertStringIncludes(text, "Jane Doe");
    assertEquals(Number(await app.db.one`SELECT author_id FROM wp_page_meta WHERE page_id = ${page.id}`), uid);
  });
});

test("wp.webhooks & wp_backup: HMAC signing and portable JSON snapshot", async () => {
  assert(signPayload("secret", '{"ok":true}').startsWith("sha256="));

  await withWpApp(["cms.backend.system.wp_backup"], async (app) => {
    const snap = await createJsonSnapshot(app);
    assert(snap.created > 0);
    assert(Array.isArray(snap.tables.page));
    await app.db.exec`CREATE TABLE booked (id INTEGER PRIMARY KEY, token TEXT)`;
    await app.db.exec`INSERT INTO booked VALUES (1, ${"xyz"})`;
    await app.db.loadTables();
    assertEquals((await createJsonSnapshot(app)).tables.booked, [{ id: 1 }]);
  });
});

test("cms.cont.wp.breadcrumb: renders trail and emits BreadcrumbList JSON-LD", async () => {
  await withWpApp(["cms.cont.wp.breadcrumb"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const parent = await root.createChild({ access: 1 });
    await parent.title("en", "Docs");
    const child = await parent.createChild({ access: 1 });
    await child.title("en", "Getting Started");
    const flex = await child.cont("main", "cms.cont.flexible");
    await flex.createCont({ module: "cms.cont.wp.breadcrumb" });

    const res = await app.fetch(new Request(`https://example.test/${await child.urlSeo("en")}`));
    assertEquals(res.status, 200);
    const out = await res.text();
    assertStringIncludes(out, "Docs");
    assertStringIncludes(out, "Getting Started");
    assertStringIncludes(out, '"@type":"BreadcrumbList"');
  });
});

test("wp.acf, wp.customizer, wp.comments & cms.cont.wp.blog: custom fields, presets, threaded comments, and JSON feed", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.customizer", "wp.comments", "cms.cont.wp.comments", "cms.cont.wp.blog", "wp.taxonomy", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings["wp.customizer"].preset("editorial");

    const root = await cms(app).node(1);
    const blog = await root.createChild({ access: 1, searchable: true });
    await blog.title("en", "Journal");
    const blogFlex = await blog.cont("main", "cms.cont.flexible");
    const blogBlock = await blogFlex.createCont({ module: "cms.cont.wp.blog" });

    const post = await blog.createChild({ access: 1, searchable: true });
    await post.title("en", "ACF & Comments Post");
    const postFlex = await post.cont("main", "cms.cont.flexible");
    await postFlex.createCont({ module: "cms.cont.wp.acf", settings: { group: "group_recipe" } });
    await postFlex.createCont({ module: "cms.cont.wp.comments" });

    await importDefinitions(app, { key: "group_recipe", title: "Recipe Info", fields: [
      { key: "field_prep", name: "prep", label: "Prep Time", type: "text" },
      { key: "field_servings", name: "servings", label: "Servings", type: "number" },
    ] });
    await setPageFields(app, post.id, "group_recipe", { prep: "15 min", servings: "4" });
    assertEquals((await getPageFields(app, post.id, "group_recipe")).prep, "15 min");

    // Seed parent + nested reply comment
    const c1 = Number(await app.db.table("wp_comment").insert({
      page_id: post.id, parent_id: 0, usr_id: 0, author_name: "Alice", author_email: "", body: "Great recipe!", status: "approved", created: 100,
    }));
    await app.db.table("wp_comment").insert({
      page_id: post.id, parent_id: c1, usr_id: 0, author_name: "Bob", author_email: "", body: "Agreed!", status: "approved", created: 200,
    });

    const postRes = await app.fetch(new Request(`https://example.test/${await post.urlSeo("en")}`));
    assertEquals(postRes.status, 200);
    const postHtml = await postRes.text();
    assertStringIncludes(postHtml, "--wp-primary:#1e3a5f");
    assertStringIncludes(postHtml, "15 min");
    assertStringIncludes(postHtml, "Great recipe!");
    assertStringIncludes(postHtml, "Agreed!");
    assertStringIncludes(postHtml, '"@type":"BlogPosting"');

    // the author archive names who has posts here, no other user
    const author = Number(await app.db.table("usr").insert({ username: "ada", given_name: "Ada", family_name: "Lovelace" }));
    const archive = async () => (await app.fetch(new Request(`https://example.test/${await blog.urlSeo("en")}?wp_author=${author}`))).text();
    assert(!(await archive()).includes("Ada Lovelace"));
    await upsertPageMeta(app, post.id, { authorId: author });
    assertStringIncludes(await archive(), "<h1>Ada Lovelace <small>(1)</small></h1>");

    // JSON Feed 1.1 from cms.cont.wp.blog
    const feedRes = await app.fetch(new Request(`https://example.test/${await blog.urlSeo("en")}?wp_feed=json&wp_blog=${blogBlock.id}`));
    assertEquals(feedRes.status, 200);
    assertStringIncludes(feedRes.headers.get("content-type") ?? "", "application/feed+json");
    const feed = await feedRes.json();
    assertEquals(feed.items.length, 1);
    assertEquals(feed.items[0].title, "ACF & Comments Post");
  });
});

test("cms.cont.wp.reusable: native system/reusable node syncs across pages", async () => {
  await withWpApp(["cms.cont.wp.reusable"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const block = await ensureReusableBlock(app, "promo", "Promo Banner", "<p>Version One Promo</p>");

    const root = await cms(app).node(1);
    const p1 = await root.createChild({ access: 1, searchable: true });
    await p1.title("en", "Landing A");
    const r1 = await (await p1.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.wp.reusable" });
    r1.settings.slug("promo");

    const p2 = await root.createChild({ access: 1, searchable: true });
    await p2.title("en", "Landing B");
    const r2 = await (await p2.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.wp.reusable" });
    r2.settings.slug("promo");

    assertStringIncludes(await (await app.fetch(new Request(`https://example.test/${await p1.urlSeo("en")}`))).text(), "Version One Promo");
    assertStringIncludes(await (await app.fetch(new Request(`https://example.test/${await p2.urlSeo("en")}`))).text(), "Version One Promo");

    // Edit the single native synced block under system/reusable/promo
    const flex = await block.cont("main", "cms.cont.flexible");
    const [textNode] = [...(await flex.children()).values()];
    await (await textNode.text("main")).lang("en").set("<p>Version Two Promo</p>");

    // twice on a page is shown twice; in itself it ends
    const again = await (await p1.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.wp.reusable", settings: { slug: "promo" } });
    const inner = await flex.createCont({ module: "cms.cont.wp.reusable", settings: { slug: "promo" } });
    const twice = await (await app.fetch(new Request(`https://example.test/${await p1.urlSeo("en")}`))).text();
    assertEquals(twice.split("Version Two Promo").length - 1, 2);
    await flex.removeChild(inner);
    await (await again.parent())?.removeChild(again);

    assertStringIncludes(await (await app.fetch(new Request(`https://example.test/${await p1.urlSeo("en")}`))).text(), "Version Two Promo");
    assertStringIncludes(await (await app.fetch(new Request(`https://example.test/${await p2.urlSeo("en")}`))).text(), "Version Two Promo");
  });
});

test("wp.customizer, author, comments & share: u2 CSS vars, Person JSON-LD, u2-time, and u2-behavior=share", async () => {
  await withWpApp(["wp.customizer", "wp.workflow", "wp.comments", "cms.cont.wp.comments", "cms.cont.wp.author", "cms.cont.wp.share"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings["wp.customizer"].preset("dark");

    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "Pro Widget");
    const flex = await page.cont("main", "cms.cont.flexible");
    await flex.createCont({ module: "cms.cont.wp.author" });
    await flex.createCont({ module: "cms.cont.wp.comments" });
    await flex.createCont({ module: "cms.cont.wp.share" });

    const uid = Number(await app.db.table("usr").insert({ username: "ada", given_name: "Ada", family_name: "Lovelace" }));
    await app.db.exec`UPDATE wp_page_meta SET author_id = ${uid} WHERE page_id = ${page.id}`;
    await app.db.table("wp_comment").insert({
      page_id: page.id, parent_id: 0, usr_id: 0, author_name: "Lena", author_email: "", body: "Excellent!", status: "approved", created: 100,
    });

    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    assertEquals(res.status, 200);
    const body = await res.text();
    assertStringIncludes(body, "color-scheme:dark;");
    assertStringIncludes(body, "--color-bg:#0f172a");
    assertStringIncludes(body, '"@type":"Person"');
    assertStringIncludes(body, "u2-behavior=share");
    assertStringIncludes(body, "wp-comment-avatar");
    assertStringIncludes(body, "<u2-time");
  });
});

test("wp.import: preserves page hierarchy (wp:post_parent) and post passwords (wp:post_password)", async () => {
  await withWpApp(["wp.taxonomy", "wp.import", "wp.password"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
  <item>
    <title>Child Page</title>
    <wp:post_id>20</wp:post_id>
    <wp:post_parent>10</wp:post_parent>
    <wp:post_name>child-page</wp:post_name>
    <wp:post_type>page</wp:post_type>
    <wp:status>publish</wp:status>
    <wp:post_password>secret123</wp:post_password>
    <content:encoded><![CDATA[<p>Secret child content</p>]]></content:encoded>
  </item>
  <item>
    <title>Parent Page</title>
    <wp:post_id>10</wp:post_id>
    <wp:post_parent>0</wp:post_parent>
    <wp:post_name>parent-page</wp:post_name>
    <wp:post_type>page</wp:post_type>
    <wp:status>publish</wp:status>
    <content:encoded><![CDATA[<p>Parent content</p>]]></content:encoded>
  </item>
</channel></rss>`;
    const res = await importWxr(app, wxr, { parentPageId: 1, lang: "en" });
    assertEquals(res.imported, 2);
    const parentNode = await cms(app).node(res.pageIds[0]);
    const childNode = await cms(app).node(res.pageIds[1]);
    assertEquals((await childNode.parent())?.id, parentNode.id);

    // Imported password-protected page returns 401 for anonymous visitors
    const locked = await app.fetch(new Request(`https://example.test/${await childNode.urlSeo("en")}`));
    assertEquals(locked.status, 401);
  });
});

test("cms.cont.wp.darkmode: applies site-wide dark theme boot script & stylesheet on all public pages", async () => {
  await withWpApp(["cms.cont.wp.darkmode"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "Regular Page Without Toggle");

    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    assertEquals(res.status, 200);
    const html = await res.text();
    assertStringIncludes(html, "wp_color_scheme");
    assertStringIncludes(html, "cms.cont.wp.darkmode/pub/main.css");
  });
});

test("security: anonymous callers are rejected on superuser WP APIs", async () => {
  await withWpApp(["wp.password", "cms.backend.system.wp_backup"], async (app) => {
    const r2 = await app.fetch(new Request("https://example.test/api/wp.password/1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "hack" }),
    }));
    assertEquals(r2.status >= 401 && r2.status <= 403, true);

    const r3 = await app.fetch(new Request("https://example.test/api/cms.backend.system.wp_backup/download"));
    assertEquals(r3.status >= 401 && r3.status <= 403, true);
  });
});

test("wp.comments: auto-flags guest link-spam and wp.workflow: caches pending_review access gate", async () => {
  await withWpApp(["wp.comments", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings["wp.comments"].requireModeration(false);
    await app.settings["wp.comments"].maxLinks(2);

    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "Discussion Page");
    const url = `https://example.test/${await page.urlSeo("en")}`;

    // Guest comment with 3 links -> auto-flagged as spam
    const spam = await submitComment(app, {}, { pageId: page.id, authorName: "Bot", body: "Visit https://a.test https://b.test https://c.test" });
    assertEquals(spam.status, "spam");

    // Clean guest comment -> approved
    const clean = await submitComment(app, {}, { pageId: page.id, authorName: "Human", body: "Helpful article!" });
    assertEquals(clean.status, "approved");

    // Pending review hides public page immediately and cache refreshes on approval
    assertEquals((await app.fetch(new Request(url))).status, 200);
    await app.db.table("wp_page_meta").update({ page_id: page.id }, { status: "pending_review" });
    assertEquals((await app.fetch(new Request(url))).status, 401);
    const reader = Number(await app.db.table("usr").insert({ username: "reader", pw: "", active: true }));
    assertEquals(await runAs(app, reader, "test", async () => (await cms(app).node(page.id)).access()), 0);
    await app.db.table("wp_page_meta").update({ page_id: page.id }, { status: "approved" });
    assertEquals((await app.fetch(new Request(url))).status, 200);
  });
});

test("schema cascades: deleting a page removes its comments, terms, meta, fields and password", async () => {
  await withWpApp(["wp.comments", "wp.taxonomy", "wp.workflow", "wp.acf", "wp.password"], async (app) => {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1 });
    await submitComment(app, {}, { pageId: page.id, authorName: "Ann", body: "Hi" });
    await assignTerm(app, page.id, await ensureTerm(app, "category", "News"));
    await setPageFields(app, page.id, "specs", { color: "red" });
    await setPagePassword(app, page.id, "secret");
    await app.db.table("page").delete(page.id);
    for (const table of ["wp_comment", "wp_term_node", "wp_page_meta", "wp_field_value", "wp_page_password"]) {
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM ${sql.id(table)} WHERE page_id = ${page.id}`), 0, table);
    }
  });
});

test("wp.backend_ux: quick-jump search is for backend users only", async () => {
  await withWpApp(["wp.backend_ux"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.db.table("usr").insert({ id: 7, username: "visitor@example.test", active: true });
    await assertRejects(() => runAs(app, 7, "test", () => app.api["wp.backend_ux"].search.get({ q: "visitor" })));
  });
});

test("security & privacy: webhooks strip credential fields and publicAuthorName never exposes login emails", () => {
  const clean = sanitizeWebhookData({ id: 5, username: "ada", pw: "scrypt$secret", password_hash: "abc", token: "xyz", pw_reset: "r", given_name: "Ada" });
  assertEquals(clean, { id: 5, username: "ada", given_name: "Ada" });

  assertEquals(publicAuthorName({ given_name: "Ada", family_name: "Lovelace", username: "ada@example.test" }), "Ada Lovelace");
  assertEquals(publicAuthorName({ username: "ada@example.test" }), "ada");
  assertEquals(publicAuthorName({ username: "editor" }), "editor");
  assertEquals(publicAuthorName({}), "Author");
});

test("wp.acf: ACF JSON, cloned fields, validation and WXR round trip", async () => {
  await withWpApp(["wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const group = {
      key: "group_recipe", title: "Recipe", active: true, location: [[{ param: "post_type", operator: "==", value: "post" }]],
      fields: [
        { key: "field_photo", name: "photos", type: "gallery", label: "Photos", return_format: "array" },
        { key: "field_intro", name: "intro", type: "clone", label: "Introduction", clone: ["group_source"], prefix_name: 1 },
        { key: "field_steps", name: "steps", type: "flexible_content", label: "Steps", min: 1, layouts: {
          layout_step: { key: "layout_step", name: "step", label: "Step", sub_fields: [
            { key: "field_rows", name: "rows", type: "repeater", label: "Rows", sub_fields: [
              { key: "field_note", name: "note", label: "Note", type: "text", required: 1 },
            ] },
          ] },
        } },
      ],
    };
    const source = { key: "group_source", title: "Source", active: false, fields: [
      { key: "field_title", name: "title", label: "Title", type: "text", custom_setting: { keep: "yes" } },
    ] };
    await importDefinitions(app, JSON.stringify(source));
    await importDefinitions(app, JSON.stringify([source, group]));
    assertEquals(await definitions(app), [group, source]);
    await assertRejects(() => importDefinitions(app, [{ ...source, title: "Changed" }, { key: "invalid" }]));
    assertEquals(await definitions(app), [group, source]);
    const groups = expand(await definitions(app));
    assertEquals(groups.length, 1);
    const fields = groups[0].fields;
    assertEquals(fields[1].name, "intro_title");
    assert(matches(group.location, { post_type: "post" }));
    assert(!matches(group.location, { post_type: "page" }));
    await assertRejects(async () => validate(fields, { steps: [] }));
    const values = { photos: ["13", "17"], intro_title: " Café ]]> 梅 ", steps: [{ acf_fc_layout: "step", rows: [{ note: "Öl" }, { note: "Salt" }] }] };
    validate(fields, values);
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: false });
    await page.title("en", "Example");
    await setPageFields(app, page.id, group.key, values);
    await setPageFields(app, page.id, group.key, { photos: ["17", "13"] });
    assertEquals(await getPageFields(app, page.id, group.key), { ...values, photos: ["17", "13"] });
    const xml = await exportAcfWxr(app, "en");
    assertStringIncludes(xml, "_steps_0_rows_1_note");
    assertStringIncludes(xml, 'a:1:{i:0;s:4:"step";}');
    const result = await importWxr(app, xml, { lang: "en" });
    assertEquals(result.imported, 1);
    assertEquals(await getPageFields(app, result.pageIds[0], group.key), { ...values, photos: [] });
  });
});

test("wp.acf: grouped and seamless clones keep flat metadata and independent conditional fields", async () => {
  const source = { key: "group_address", title: "Address", active: false, fields: [
    { key: "field_enabled", label: "Show", name: "enabled", type: "true_false" },
    { key: "field_city", label: "City", name: "city", type: "text", required: 1,
      conditional_logic: [[{ field: "field_enabled", operator: "==", value: "1" }]] },
  ] };
  const clone = (name: string, display: string) => ({
    key: "field_" + name, name, label: name, type: "clone", clone: [source.key], display, prefix_name: 1,
  });
  const group = { key: "group_delivery", title: "Delivery", fields: [
    clone("home", "group"), { ...clone("work", "seamless"), conditional_logic: [[{ field: "field_show", operator: "==", value: "1" }]] },
    { key: "field_show", label: "Show work", name: "show", type: "true_false" },
  ] };
  const fields = expand([source, group])[0].fields;
  const values = { home_enabled: "1", home_city: "Zürich", work_enabled: "0", show: "1" };
  validate(fields, values);
  await assertRejects(async () => validate(fields, { ...values, home_city: "" }));
  await assertRejects(async () => validate(fields, { ...values, work_enabled: "1" }));
  validate(fields, { ...values, show: "0", work_enabled: "1" });
  const meta = toMeta(fields, values);
  assertEquals(meta._home_city, "field_city");
  assert(!Object.hasOwn(meta, "home"));
  assertEquals(fromMeta(fields, meta), values);
  const changed = expand([source, { ...group, fields: [clone("home", "seamless"), ...group.fields.slice(1)] }])[0].fields;
  assertEquals(fromMeta(changed, meta), values);
  assertEquals(source.fields[1].name, "city");
});

test("wp.acf: WordPress serialized metadata uses UTF-8 lengths and rejects object payloads", async () => {
  const raw = 'a:2:{s:5:"title";s:4:"Öl!";s:3:"url";s:1:"/";}';
  assertEquals(serialize({ title: "Öl!", url: "/" }), raw);
  assertEquals(unserialize(raw), { title: "Öl!", url: "/" });
  await assertRejects(async () => unserialize('a:1:{i:0;O:8:"stdClass":0:{}}'));
});

test("wp.acf: two instances of the same ACF block keep independent data and order", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    await importDefinitions(app, [{
      key: "group_all", title: "All pages", location: [[{ param: "post_type", operator: "==", value: "page" }]],
      fields: [{ name: "tagline", label: "Tagline", key: "field_tagline", type: "text" }],
    }, { key: "group_card", title: "Card",
      location: [[{ param: "block", operator: "==", value: "acf/card" }]],
      fields: [{ name: "title", label: "Title", key: "field_card_title", type: "text" }],
    }]);
    const block = (title: string) => `<!-- wp:acf/card {"name":"acf/card","data":{"title":"${title}","_title":"field_card_title"},"mode":"preview"} /-->`;
    const xml = `<rss><channel><item><title>Cards</title><wp:post_type>page</wp:post_type>
      <content:encoded><![CDATA[${block("First")}<p>Middle</p><!-- wp:acf/card {"data":{"field_card_title":"Last"}} /-->]]></content:encoded></item></channel></rss>`;
    await importWxr(app, xml, { lang: "en" });
    const out = await exportAcfWxr(app, "en");
    assertEquals(out.match(/wp:acf\/card/g)?.length, 2);
    assertStringIncludes(out, "<wp:post_type><![CDATA[page]]></wp:post_type>");
    assert(out.indexOf("First") >= 0 && out.indexOf("First") < out.indexOf("Middle") && out.indexOf("Middle") < out.indexOf("Last"));
    assertStringIncludes(out, '"mode":"preview"');
  });
});

test("wp.acf: taxonomy fields remap WXR terms and load assigned categories in the editor and frontend", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const admin = Number(await app.db.table("usr").insert({ username: "editor@example.test", active: true, superuser: true }));
    const group = { key: "group_tags", title: "Tags", location: [[{ param: "post_taxonomy", operator: "==", value: "post_tag:coffee" }]], fields: [
      { key: "field_tags", name: "tags", label: "Topics", type: "taxonomy", taxonomy: "post_tag", field_type: "checkbox" },
      { key: "field_kind", name: "kind", label: "Kind", type: "taxonomy", taxonomy: "category", field_type: "select", load_terms: 1, save_terms: 1 },
    ] };
    await importDefinitions(app, group);
    const xml = `<rss><channel>
      <wp:category><wp:term_id>271</wp:term_id><wp:category_nicename><![CDATA[drinks]]></wp:category_nicename><wp:cat_name>Drinks</wp:cat_name></wp:category>
      <wp:tag><wp:term_id>272</wp:term_id><wp:tag_slug>coffee</wp:tag_slug><wp:tag_name><![CDATA[Coffee & Tea]]></wp:tag_name></wp:tag>
      <wp:tag><wp:term_id>273</wp:term_id><wp:tag_slug>loose</wp:tag_slug><wp:tag_name>Loose</wp:tag_name></wp:tag>
      <item><title>Roasts</title><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <category domain="category" nicename="drinks"><![CDATA[Drinks]]></category>
      <category domain="post_tag" nicename="coffee"><![CDATA[Coffee & Tea]]></category>
      <wp:postmeta><wp:meta_key>tags</wp:meta_key><wp:meta_value>${serialize(["272", "271", "273"])}</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_tags</wp:meta_key><wp:meta_value>field_tags</wp:meta_value></wp:postmeta>
      </item></channel></rss>`;
    const { pageIds } = await importWxr(app, xml, { lang: "en" });
    const page = await cms(app).node(pageIds[0]);
    const [category, tag] = await termsOfPage(app, page.id);
    const loose = await app.db.one`SELECT id FROM wp_term WHERE slug = ${"loose"}`;
    assert(loose);
    const tags = [String(tag.id), String(loose)];
    assertEquals(await getPageFields(app, page.id, group.key), { tags });
    await runAs(app, admin, "test", async () => {
      const [match] = await app.api["wp.acf"].editor(page.id).get() as { values: unknown }[];
      assertEquals(match.values, { tags, kind: String(category.id) });
    });
    const flex = await page.cont("main", "cms.cont.flexible");
    await flex.createCont({ module: "cms.cont.wp.acf", settings: { group: group.key } });
    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    const body = await res.text();
    assertStringIncludes(body, "<dd>Drinks</dd>");
    assertStringIncludes(body, "<dd>Coffee &amp; Tea, <wp-acf-term");
    assertStringIncludes(body, "wp.acf/pub/terms.mjs");
    const out = await exportAcfWxr(app, "en");
    assertStringIncludes(out, "<wp:category_nicename><![CDATA[drinks]]>");
    assertStringIncludes(out, '<category domain="post_tag" nicename="coffee">');
    const again = await importWxr(app, out, { lang: "en" });
    assertEquals(await getPageFields(app, again.pageIds[0], group.key), { tags });
    assertEquals(await termsOfPage(app, again.pageIds[0]), [category, tag]);
    const writer = Number(await app.db.table("usr").insert({ username: "writer@example.test", active: true }));
    await app.db.table("page_access_usr").insert({ page_id: page.id, usr_id: writer, access: 2 });
    await runAs(app, writer, "test", async () => {
      await app.api["wp.acf"].editor(page.id).put({ groups: { group_tags: { kind: "", tags: [String(tag.id)] } } });
      assertEquals(await termsOfPage(app, page.id), [category, tag]);
      assertEquals(await getPageFields(app, page.id, group.key), { tags: [String(tag.id)] });
    });
    const bread = await ensureTerm(app, "category", "Bread");
    await runAs(app, admin, "test", async () => {
      const update = (kind: string) => app.api["wp.acf"].editor(page.id).put({ groups: { group_tags: { kind } } });
      await update(String(bread));
      await assertRejects(() => update(String(tag.id)));
      assertEquals((await termsOfPage(app, page.id)).map(t => t.name), ["Bread", "Coffee & Tea"]);
      assertEquals(await getPageFields(app, page.id, group.key), { tags: [String(tag.id)], kind: String(bread) });
      await update("");
      assertEquals(await termsOfPage(app, page.id), [tag]);
    });
  });
});

test("wp.acf: bidirectional page fields repair, remove and restrict reverse links without chaining", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf"], async app => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const admin = Number(await app.db.table("usr").insert({ username: "admin@example.test", active: true, superuser: true }));
    const editor = Number(await app.db.table("usr").insert({ username: "writer@example.test", active: true }));
    const source = await root.createChild({ access: 2, visible: true });
    const other = await root.createChild({ access: 1, visible: true });
    const third = await root.createChild({ access: 1, visible: true });
    const location = [[{ param: "post_type", operator: "==", value: "page" }]];
    const related = { key: "field_related", name: "related", label: "Related", type: "relationship",
      bidirectional: 1, bidirectional_target: ["field_related", "field_parent", "field_text"] };
    const parent = { key: "field_parent", name: "parent", label: "Parent", type: "post_object",
      bidirectional: 1, bidirectional_target: ["field_chain"] };
    const chain = { key: "field_chain", name: "chain", label: "Chain", type: "relationship" };
    await importDefinitions(app, [
      { key: "group_related", title: "Related", location, fields: [related, chain] },
      { key: "group_info", title: "Info", location, fields: [parent, { key: "field_text", name: "text", label: "Text", type: "text" }] },
    ]);
    const read = (id: number) => getPageFields(app, id, "group_related");
    const write = (id: number, related: string[]) => app.api["wp.acf"].values(id).put({ group: "group_related", values: { related } });
    await runAs(app, editor, "test", () => write(source.id, [String(other.id)]));
    assertEquals(await read(other.id), {});
    assertEquals(await read(source.id), { related: [String(other.id)] });
    await runAs(app, admin, "test", async () => {
      await setPageFields(app, other.id, "group_related", { related: [String(third.id)] });
      await write(source.id, [String(other.id)]);
      await write(source.id, [String(other.id)]);
      assertEquals(await read(other.id), { related: [String(third.id), String(source.id)] });
      assertEquals(await getPageFields(app, other.id, "group_info"), { parent: String(source.id) });
      assertEquals(await read(source.id), { related: [String(other.id)] });
      await assertRejects(() => write(third.id, [String(other.id)]));
      assertEquals(await read(third.id), {});
      await assertRejects(() => write(source.id, ["invalid"]));
      assertEquals(await read(source.id), { related: [String(other.id)] });
      await write(source.id, []);
      assertEquals(await read(other.id), { related: [String(third.id)] });
      assertEquals(await getPageFields(app, other.id, "group_info"), { parent: "" });
      const block = await source.createCont({ module: "cms.cont.wp.acf", settings: { group: "group_related" } });
      cmsCtx(getCtx()).editmode = 1;
      await block.html({ acf: JSON.stringify({ related: [String(other.id)] }) });
      assertEquals(await getPageFields(app, other.id, "group_info"), { parent: String(source.id) });
      await write(source.id, [String(source.id)]);
      assertEquals(await read(source.id), { related: [String(source.id)] });
    });
  });
});

test("wp.acf: WXR user references need an explicit active account mapping", async () => {
  await withWpApp(["wp.acf", "cms.backend.cms.wp_import", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const active = Number(await app.db.table("usr").insert({ username: "reader", active: true }));
    await app.db.table("usr").insert({ username: "inactive", active: false });
    const group = { key: "group_authors", title: "Authors", fields: [
      { key: "field_writer", name: "writer", label: "Writer", type: "user" },
      { key: "field_team", name: "team", label: "Team", type: "group", sub_fields: [
        { key: "field_editors", name: "editors", label: "Editors", type: "user", multiple: 1 },
      ] },
    ] };
    await importDefinitions(app, group);
    const meta = toMeta(group.fields, { writer: String(active), team: { editors: ["3901", "3902", "3903"] } });
    const xml = `<rss><channel><item><title>Test</title><wp:post_id>40</wp:post_id><wp:post_type>page</wp:post_type>
      ${Object.entries(meta).map(([key, value]) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key>
        <wp:meta_value>${Array.isArray(value) ? serialize(value) : value}</wp:meta_value></wp:postmeta>`).join("")}</item></channel></rss>`;
    const admin = Number(await app.db.table("usr").insert({ username: "owner", active: true, superuser: true }));
    const backend = await (await cms(app).node(1)).createCont({ module: "cms.backend.cms.wp_import" });
    await runAs(app, admin, "test", async () => {
      const rendered = String(await backend.html({ run_import: "1", xml, acf_user_3901: "reader" }));
      assertStringIncludes(rendered, "<wp-wxr-users");
      assertStringIncludes(rendered, "the blog list may show your name as the author");
      assertStringIncludes(rendered, "Skipped ACF user references");
      assertStringIncludes(rendered, active + ", 3902, 3903");
    });
    const result = await importWxr(app, xml, { userMapping: { 3901: "reader", 3902: "inactive", 3903: "absent" } });
    assertEquals(result.missingUsers, [active, 3902, 3903]);
    assertEquals(await getPageFields(app, result.pageIds[0], group.key), { writer: "", team: { editors: [String(active)] } });
    const out = await exportAcfWxr(app, "en");
    const unmapped = await importWxr(app, out);
    assertEquals(unmapped.missingUsers, [active]);
    assertEquals(await getPageFields(app, unmapped.pageIds[0], group.key), { writer: "", team: { editors: [] } });
  });
});

test("wp.acf: relationships remap forward references without linking unrelated local IDs", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const group = { key: "group_links", title: "Reading list", fields: [
      { key: "field_related", name: "related", label: "Related", type: "relationship" },
      { key: "field_author", name: "author", label: "Author", type: "post_object" },
      { key: "field_more", name: "more", label: "More", type: "page_link" },
    ] };
    await importDefinitions(app, group);
    const item = (id: number, related: string[], author: string, more: string) => {
      const meta = toMeta(group.fields, { related, author, more });
      return `<item><title>Item ${id}</title><wp:post_id>${id}</wp:post_id>
        <wp:status>publish</wp:status><wp:post_type>page</wp:post_type>
        ${Object.entries(meta).map(([key, value]) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key>
          <wp:meta_value>${Array.isArray(value) ? serialize(value) : value}</wp:meta_value></wp:postmeta>`).join("")}</item>`;
    };
    const xml = `<rss><channel>${item(50, ["60", "1", "70"], "1", "70")}${item(60, [], "50", "https://example.org/")}${item(70, [], "60", "50")}</channel></rss>`;
    const { pageIds, missingPages } = await importWxr(app, xml, { lang: "en" });
    assertEquals(missingPages, [1]);
    const [first, second, third] = pageIds.map(String);
    assertEquals(await getPageFields(app, pageIds[0], group.key), { related: [second, third], author: "", more: third });
    assertEquals(await getPageFields(app, pageIds[1], group.key), { related: [], author: first, more: "https://example.org/" });
    const page = await cms(app).node(pageIds[0]);
    const flex = await page.cont("main", "cms.cont.flexible");
    await flex.createCont({ module: "cms.cont.wp.acf", settings: { group: group.key } });
    const response = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    const body = await response.text();
    assertStringIncludes(body, "wp.acf/pub/links.mjs");
    assertStringIncludes(body, `?cmspid=${second}&amp;lang=en`);
    assert(!body.includes('wp-acf-page data-id="1"'));
    const out = await exportAcfWxr(app, "en");
    const reimport = await importWxr(app, out, { lang: "en" });
    assertEquals(reimport.missingPages, []);
    const [, next, last] = reimport.pageIds.map(String);
    assertEquals(await getPageFields(app, reimport.pageIds[0], group.key), { related: [next, last], author: "", more: last });
  });
});

test("wp.acf: nested block field keys become ordered WordPress rows and survive WXR reimport", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const group = {
      key: "group_menu", title: "Menu", location: [[{ param: "block", operator: "==", value: "acf/menu" }]],
      fields: [{ key: "field_sections", name: "sections", label: "Sections", type: "flexible_content", layouts: {
        layout_menu: { key: "layout_menu", name: "menu", label: "Menu", sub_fields: [
          { key: "field_drinks", name: "drinks", label: "Drinks", type: "repeater", sub_fields: [
            { key: "field_item", name: "item", label: "Item", type: "group", sub_fields: [
              { key: "field_name", name: "name", label: "Name", type: "text" },
            ] },
          ] },
        ] },
      } }],
    };
    await importDefinitions(app, group);
    const data = { field_sections: [{ acf_fc_layout: "menu", field_drinks: {
      "row-8": { field_item: { field_name: "Öl" } }, "row-1": { item: { name: "Café" } },
    } }] };
    assertEquals(fromMeta(group.fields, data), {});
    const field = { key: "field_code", name: "code", label: "Code", type: "text" };
    const code = 'a:1:{i:0;s:3:"raw";}';
    assertEquals(fromMeta([field], { field_code: code }, "", { pages: new Map(), media: new Map(), block: true }), { code });
    const xml = `<rss><channel><item><title>Menu</title><wp:post_type>page</wp:post_type>
      <content:encoded><![CDATA[<!-- wp:acf/menu ${JSON.stringify({ data })} /-->]]></content:encoded></item></channel></rss>`;
    const read = async (source: string) => {
      const { pageIds } = await importWxr(app, source, { lang: "en" });
      const page = await cms(app).node(pageIds[0]);
      const flex = await page.cont("main", "cms.cont.flexible");
      return getPageFields(app, (await flex.conts()).find((c) => c.vs.module === "cms.cont.wp.acf")!.id, group.key);
    };
    const expected = { sections: [{ acf_fc_layout: "menu", drinks: [{ item: { name: "Öl" } }, { item: { name: "Café" } }] }] };
    assertEquals(await read(xml), expected);
    const out = await exportAcfWxr(app, "en");
    assertStringIncludes(out, '"_sections_0_drinks_0_item_name":"field_name"');
    assertStringIncludes(out, '"sections_0_drinks_1_item_name":"Café"');
    assertEquals(await read(out), expected);
  });
});

test("wp.acf: multiple field groups on a block and page-backed block data", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const group = (name: string, block: string) => ({
      key: "group_" + name, title: name, location: [[{ param: "block", operator: "==", value: block }]],
      fields: [{ key: "field_" + name, name, label: name, type: "text" }],
    });
    await importDefinitions(app, [group("subtitle", "acf/banner"), group("headline", "acf/banner"), group("phone", "acf/contact"),
      group("website", "acf/contact"), group("internal", "acf/staff")]);
    const xml = `<rss><channel><item><title>Business</title><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <content:encoded><![CDATA[<!-- wp:acf/banner {"data":{"headline":"Welcome","_headline":"field_headline","subtitle":"Open daily","_subtitle":"field_subtitle"}} /-->
        <!-- wp:acf/contact {"mode":"preview"} /-->]]></content:encoded>
      <wp:postmeta><wp:meta_key>website</wp:meta_key><wp:meta_value>company.test</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_website</wp:meta_key><wp:meta_value>field_website</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>internal</wp:meta_key><wp:meta_value>staff-only</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_internal</wp:meta_key><wp:meta_value>field_internal</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>phone</wp:meta_key><wp:meta_value>123456</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_phone</wp:meta_key><wp:meta_value>field_phone</wp:meta_value></wp:postmeta>
      </item></channel></rss>`;
    const { pageIds } = await importWxr(app, xml, { lang: "en" });
    const page = await cms(app).node(pageIds[0]);
    const flex = await page.cont("main", "cms.cont.flexible");
    const [, banner, contact] = await flex.conts(); // first: the title
    assertEquals(await getPageFields(app, banner.id, "group_subtitle"), { subtitle: "Open daily" });
    assertEquals(await getPageFields(app, contact.id, "group_phone"), {});
    assertEquals(await getPageFields(app, page.id, "group_phone"), { phone: "123456" });
    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    const body = await res.text();
    assert(!body.includes("staff-only"));
    for (const value of ["Welcome", "Open daily", "123456", "company.test"]) assertStringIncludes(body, value);
    const out = await exportAcfWxr(app, "en");
    assertStringIncludes(out, '"subtitle":"Open daily"');
    assertStringIncludes(out, '"headline":"Welcome"');
    assertEquals(out.match(/123456/g)?.length, 1);
    assertStringIncludes(out, "<wp:meta_key><![CDATA[phone]]>");
    assert(!out.match(/wp:acf\/contact [^>]*"data"/));
  });
});

test("wp.acf: nested blocks keep editable child nodes and WXR boundaries", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    await importDefinitions(app, { key: "group_panel", title: "Panel",
      location: [[{ param: "block", operator: "==", value: "acf/panel" }]],
      fields: [{ name: "heading", label: "Heading", key: "field_panel_heading", type: "text" }],
    });
    const xml = `<rss><channel><item><title>Nested</title><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <content:encoded><![CDATA[<!-- wp:acf/panel {"align":"wide"} -->
        <!-- wp:paragraph --><p>Introduction</p><!-- /wp:paragraph -->
        <!-- wp:acf/panel {"data":{"heading":"Tip","_heading":"field_panel_heading"}} -->
        <p>Try it</p><!-- /wp:acf/panel -->
        <p>Conclusion</p><!-- /wp:acf/panel --><p>Afterwards</p>]]></content:encoded></item></channel></rss>`;
    const { pageIds } = await importWxr(app, xml, { lang: "en" });
    const page = await cms(app).node(pageIds[0]);
    const flex = await page.cont("main", "cms.cont.flexible");
    const [title, panel, after] = await flex.conts();
    assertEquals([title.vs.module, after.vs.module], ["cms.cont.section", "cms.cont.section"]);
    const [intro, tip, end] = await panel.conts();
    assertEquals([intro.vs.module, tip.vs.module, end.vs.module], ["cms.cont.text", "cms.cont.wp.acf", "cms.cont.text"]);
    await setPageFields(app, tip.id, "group_panel", { heading: "Edited tip" });
    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    const body = await res.text();
    assertEquals(res.status, 200);
    assert(/Introduction.*Edited tip.*Try it.*Conclusion.*Afterwards/s.test(body));
    const out = await exportAcfWxr(app, "en");
    assertStringIncludes(out, '"align":"wide"');
    assert(/wp:acf\/panel .*Introduction.*wp:acf\/panel .*Edited tip.*Try it.*\/wp:acf\/panel.*Conclusion.*\/wp:acf\/panel.*Afterwards/s.test(out));
  });
});

test("wp.acf: public options block renders nested rows and layouts without editor or hidden values", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "cms.backend.cms.wp_acf"], async app => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, visible: true });
    await page.title("en", "Recipe");
    const flex = await page.cont("main", "cms.cont.flexible");
    const backend = await root.createCont({ module: "cms.backend.cms.wp_acf" });
    const admin = Number(await app.db.table("usr").insert({ username: "owner@example.test", active: true, superuser: true }));
    const group = { key: "group_recipe", title: "Recipe", location: [[{ param: "options_page", operator: "==", value: "recipe" }]], fields: [
      { key: "field_schedule", name: "", label: "Schedule", type: "tab" },
      { key: "field_date", name: "date", label: "Date", type: "date_picker", display_format: "d.m.Y" },
      { key: "field_start", name: "start", label: "Start", type: "date_time_picker", display_format: "Y-m-d g:i A" },
      { key: "field_shopping", name: "", label: "Shopping", type: "tab" },
      { key: "field_rows", name: "rows", label: "Ingredients", type: "repeater", sub_fields: [
        { key: "field_food", name: "food", label: "Ingredient", type: "text" },
        { key: "field_secret", name: "secret", label: "Secret", type: "password" },
        { key: "field_details", name: "details", label: "Details", type: "text", conditional_logic: [[{ field: "field_food", operator: "==", value: "Salt" }]] },
      ] },
      { key: "field_cooking", name: "", label: "Cooking", type: "accordion", open: 1 },
      { key: "field_method", name: "method", label: "Method", type: "flexible_content", layouts: [
        { key: "layout_step", name: "step", label: "Step", sub_fields: [{ key: "field_note", name: "note", label: "Note", type: "text" }] },
      ] },
    ] };
    const options = { key: "ui_options_page_recipe", title: "Recipe options", menu_slug: "recipe" };
    await flex.createCont({ module: "cms.cont.wp.acf", settings: { group: group.key, options: true } });
    await importDefinitions(app, [group, options]);
    const acf = JSON.stringify({
      date: "20270417", start: "2027-04-17 14:30:00",
      rows: [{ food: "<b>Oil</b>", secret: "private-password", details: "hidden-detail" }, { food: "Salt", details: "Fine" }],
      method: [{ acf_fc_layout: "step", note: "Stir gently" }],
    });
    await runAs(app, admin, "test", () => backend.html({ page: options.key, group: group.key, acf }));
    const res = await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`));
    const body = await res.text();
    assertEquals(res.status, 200);
    assertStringIncludes(body, "<u2-tabs><h4>Schedule</h4>");
    assertStringIncludes(body, "<h4>Shopping</h4>");
    assertStringIncludes(body, "<details open><summary>Cooking</summary>");
    assertStringIncludes(body, "17.04.2027");
    assertStringIncludes(body, "2027-04-17 2:30 PM");
    assertStringIncludes(body, "<thead>");
    assertStringIncludes(body, "&lt;b&gt;Oil&lt;/b&gt;");
    assertStringIncludes(body, "<td>Fine");
    assertStringIncludes(body, "<ol><li><strong>Step</strong> Stir gently");
    assert(!/private-password|hidden-detail|wp-acf-fields|wp\.acf\/pub\/editor/.test(body));
  });
});

test("wp.acf: backend options, automatic page assignment, editor permissions and saved values", async () => {
  await withWpApp(["wp.acf", "cms.backend.cms.wp_acf"], async app => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const admin = Number(await app.db.table("usr").insert({ username: "admin@example.test", active: true, superuser: true }));
    const guest = Number(await app.db.table("usr").insert({ username: "guest@example.test", active: true }));
    const page = await root.createChild({ access: 1, visible: true });
    const backend = await root.createCont({ module: "cms.backend.cms.wp_acf" });
    const group = { key: "group_contact", title: "Contact", fields: [
      { key: "field_phone", label: "Phone", name: "phone", type: "text", required: 1 },
    ], location: [[{ param: "post_type", operator: "==", value: "page" }], [{ param: "options_page", operator: "==", value: "contact" }]] };
    const options = { key: "ui_options_page_contact", title: "Contact details", menu_slug: "contact" };
    await runAs(app, admin, "test", async () => {
      const rendered = String(await backend.html({ json: JSON.stringify([group, options]) }));
      assertStringIncludes(rendered, "wp-acf-builder");
      assertStringIncludes(rendered, "Contact details");
      const result = String(await backend.html({ page: options.key, group: group.key, acf: JSON.stringify({ phone: "1234" }) }));
      assertStringIncludes(result, "wp-acf-fields");
      assertStringIncludes(result, "1234");
      const api = app.api["wp.acf"];
      const groups = await api.editor(page.id).get();
      assert(Array.isArray(groups));
      assertEquals(groups[0].group.key, group.key);
      await api.values(page.id).put({ group: group.key, values: { phone: "5678" } });
      assertEquals(await getPageFields(app, page.id, group.key), { phone: "5678" });
      assertEquals(await definitions(app), [group, options]);
      const selection = JSON.stringify([group.key]);
      await backend.html({ deactivate: selection });
      assertEquals(await api.editor(page.id).get(), []);
      assertEquals(await definitions(app), [{ ...group, active: false }, options]);
      await backend.html({ activate: selection });
      assertEquals(await api.editor(page.id).get(), [{ group: { ...group, active: true }, values: { phone: "5678" } }]);
      assertStringIncludes(String(await backend.html({ page: options.key })), "1234");
    });
    await assertRejects(() => runAs(app, guest, "test", () => app.api["wp.acf"].editor(page.id).get()));
  });
});

test("wp.acf: only enabled choice settings allow custom values", async () => {
  const field = { key: "field_color", name: "color", label: "Color", type: "checkbox", choices: { blue: "Blue" } };
  const values = { color: ["blue", "green"] };
  await assertRejects(async () => validate([{ ...field, allow_custom: "0" }], values));
  validate([{ ...field, allow_custom: 1 }], values);
  validate([{ ...field, type: "radio", other_choice: 1 }], { color: "green" });
});

test("wp.acf: one update validates all page groups and the block picker respects edit access", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf"], async app => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const admin = Number(await app.db.table("usr").insert({ username: "editor@example.test", active: true, superuser: true }));
    const guest = Number(await app.db.table("usr").insert({ username: "visitor@example.test", active: true }));
    const page = await root.createChild({ access: 1, visible: true });
    const block = await page.createCont({ module: "cms.cont.wp.acf" });
    const location = [[{ param: "post_type", operator: "==", value: "page" }], [{ param: "options_page", operator: "==", value: "shop" }]];
    await importDefinitions(app, [
      { key: "group_name", title: "Name", location, fields: [{ key: "field_name", name: "name", type: "text", label: "Name" }] },
      { key: "group_price", title: "Price", location, fields: [{ key: "field_price", name: "price", type: "number", label: "Price", min: 1 }] },
      { key: "group_inactive", title: "Inactive", active: false, fields: [] },
      { key: "ui_options_page_shop", title: "Shop", menu_slug: "shop", post_id: "branch" },
    ]);
    const changes = { group_name: { name: "Mocha", extra: "discard" }, group_price: { price: "4" } };
    await runAs(app, admin, "test", async () => {
      const editor = app.api["wp.acf"].editor(page.id);
      await assertRejects(() => editor.put({ groups: { ...changes, group_price: { price: "-1" } } }));
      await assertRejects(() => editor.put({ groups: { ...changes, group_inactive: {} } }));
      assertEquals(await getPageFields(app, page.id, "group_name"), {});
      await editor.put({ groups: changes });
      assertEquals(await getPageFields(app, page.id, "group_name"), { name: "Mocha" });
      assertEquals(await getPageFields(app, page.id, "group_price"), { price: "4" });
      const ref = app.api.cms.node(block.id);
      const options = await block.module!.plugin.cms.node.api(block, { do: "groups" });
      assertEquals(options.map((g: { key: string }) => g.key), ["group_name", "group_price"]);
      assertEquals(options[0].optionsOnly, false);
      assertEquals(options[0].options, [{ title: "Shop", post_id: "branch" }]);
      await ref.settings.put({ value: { group: options[0].key, options: false } });
      assertEquals((await ref.settings.get() as { group: string }).group, "group_name");
      assertStringIncludes(String(await block.html()), "Mocha");
    });
    await runAs(app, guest, "test", async () => {
      await assertRejects(() => app.api["wp.acf"].editor(page.id).put({ groups: changes }));
      assertEquals(await block.module!.plugin.cms.node.api(block, { do: "groups" }), []);
    });
  });
});

test("wp.acf: option lists respect custom storage, field references and atomic updates", async () => {
  await withWpApp(["wp.acf", "cms.backend.cms.wp_acf"], async app => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const backend = await root.createCont({ module: "cms.backend.cms.wp_acf" });
    const admin = Number(await app.db.table("usr").insert({ username: "admin@example.test", active: true, superuser: true }));
    const main = { key: "ui_options_page_main", title: "Main", menu_slug: "main" };
    const other = { key: "ui_options_page_other", title: "Other", menu_slug: "other", post_id: "branch" };
    const location = [main, other].map(page => [{ param: "options_page", operator: "==", value: page.menu_slug }]);
    await importDefinitions(app, [main, other,
      { key: "group_address", title: "Address", location, fields: [
        { key: "field_city", name: "city", label: "City", type: "text" },
        { key: "field_region", name: "region", label: "Region", type: "text" },
      ] },
      { key: "group_hours", title: "Hours", location, fields: [
        { key: "field_hours", name: "hours", label: "Hours", type: "repeater", sub_fields: [
          { key: "field_day", name: "day", label: "Day", type: "number", min: 1, max: 7 },
        ] },
      ] },
    ]);
    const list = (values: Record<string, unknown>) => JSON.stringify(Object.entries(values).map(([option_name, option_value]) => ({ option_name, option_value })));
    const entries = {
      branch_city: "Zürich", _branch_city: "field_city", branch_hours: "1", _branch_hours: "field_hours",
      branch_hours_0_day: "4", _branch_hours_0_day: "field_day", branch_region: "wrong reference",
      _branch_region: "field_bad", options_city: "wrong prefix", _options_city: "field_city", siteurl: "unrelated",
    };
    await runAs(app, admin, "test", async () => {
      await backend.html({ page: main.key, group: "group_address", acf: JSON.stringify({ city: "Bern" }) });
      const form = { page: other.key, group_address: JSON.stringify({ city: "Luzern" }), group_hours: JSON.stringify({ hours: [{ day: "3" }] }) };
      const saved = String(await backend.html(form));
      assertEquals(saved.match(/<wp-acf-fields/g)?.length, 2);
      assertEquals(saved.match(/<button>/g)?.length, 1);
      const rejected = String(await backend.html({ ...form, group_address: '{"city":"Genf"}', group_hours: '{"hours":[{"day":"9"}]}' }));
      assertStringIncludes(rejected, "Invalid value for Day");
      assertStringIncludes(rejected, "Luzern");
      const result = String(await backend.html({ page: other.key, wpOptions: list(entries) }));
      assertStringIncludes(result, "Zürich");
      assertStringIncludes(result, "_branch_hours_0_day");
      assert(!/wrong reference|wrong prefix|unrelated|Bern/.test(result));
      const invalid = list({ ...entries, branch_city: "Basel", branch_hours_0_day: "8" });
      assertStringIncludes(String(await backend.html({ page: other.key, wpOptions: invalid })), "Invalid value for Day");
      const rows = await app.db.query`SELECT slug, options_json FROM wp_field_group WHERE slug LIKE ${"group_%"}`;
      const data = Object.fromEntries(rows.map(row => [row.slug, JSON.parse(String(row.options_json))]));
      assertEquals(data.group_address, { options: { city: "Bern" }, branch: { city: "Zürich" } });
      assertEquals(data.group_hours, { branch: { hours: [{ day: "4" }] } });
    });
  });
});

test("wp.acf: gallery export includes public attachments and keeps private file URLs out", async () => {
  await withWpApp(["wp.acf", "wp.import"], async app => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true });
    await page.title("en", "Gallery");
    const photo = await app.dbFiles.add(new File(["example"], "sample.jpg", { type: "image/jpeg" }));
    await photo.setVs({ access: true });
    const hidden = await app.dbFiles.add(new File(["private"], "private.jpg", { type: "image/jpeg" }));
    await hidden.setVs({ access: false });
    await importDefinitions(app, { key: "group_photos", title: "Photos", fields: [
      { key: "field_gallery", type: "gallery", label: "Gallery", name: "gallery" },
    ] });
    await setPageFields(app, page.id, "group_photos", { gallery: [photo.id, hidden.id] });
    const xml = await exportAcfWxr(app, "en");
    assertStringIncludes(xml, "<wp:attachment_url>");
    assertStringIncludes(xml, "sample.jpg");
    assert(!xml.includes("private.jpg"));
    const id = xml.match(/<wp:post_id>(\d+)<\/wp:post_id><wp:post_type>attachment/)?.[1];
    assert(id && Number(id) !== page.id);
    assertEquals(unserialize(parseWxr(xml)[0].meta.gallery), [id]);
    const result = await importWxr(app, xml, { lang: "en" });
    assertEquals(result.missingMedia, [Number(id)]);
    assertEquals(await getPageFields(app, result.pageIds[0], "group_photos"), { gallery: [] });
  });
});

test("wp.acf: WXR imports public media and metadata without reusing unrelated file IDs", async () => {
  await withWpApp(["wp.acf", "wp.import", "wp.media", "wp.taxonomy", "wp.workflow", "wp.password"], async app => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true });
    await page.title("en", "Portfolio");
    const source = await app.dbFiles.add(new File(["image"], "beans.jpg", { type: "image/jpeg" }));
    await source.setVs({ access: true });
    const meta = { title: "Coffee", alt: "Fresh beans & a cup", caption: "Harvest ]]> 2026", description: "At the farm" };
    await upsertFileMeta(app, source.id, meta);
    const group = { key: "group_portfolio", title: "Portfolio", fields: [
      { name: "photos", key: "field_photos", type: "gallery", label: "Photos" },
      { name: "icon", key: "field_icon", type: "icon_picker", label: "Icon" },
      { name: "card", key: "field_card", type: "group", label: "Card", sub_fields: [
        { name: "cover", key: "field_cover", type: "image", label: "Cover" },
        { name: "file", key: "field_file", type: "file", label: "File" },
      ] },
    ] };
    await importDefinitions(app, group);
    const values = (id: string) => ({ photos: id ? [id] : [], icon: { type: "media_library", value: id }, card: { cover: id, file: id } });
    await setPageFields(app, page.id, group.key, values(String(source.id)));
    const xml = await exportAcfWxr(app, "en");
    assertEquals(xml.match(/<wp:attachment_url>/g)?.length, 1);
    const oldId = Number(parseWxr(xml)[0].meta.card_cover);
    assert(oldId > 0);
    const local = await app.dbFiles.add(new File(["unrelated"], "local.jpg"));
    const collision = xml.replaceAll(String(oldId) + "</wp:post_id><wp:post_type>attachment", String(local.id) + "</wp:post_id><wp:post_type>attachment")
      .replace("<![CDATA[" + oldId + "]]></wp:meta_value>", "<![CDATA[" + local.id + "]]></wp:meta_value>");
    const skipped = await importWxr(app, collision, { lang: "en" });
    assert(skipped.missingMedia.includes(local.id));
    assertEquals(await getPageFields(app, skipped.pageIds[0], group.key), values(""));
    const add = app.dbFiles.add.bind(app.dbFiles);
    let fail = true;
    app.dbFiles.add = async () => {
      const file = await add();
      const replace = file.replaceBy.bind(file);
      file.replaceBy = async url => {
        assertStringIncludes(url, "beans.jpg");
        if (fail) throw new Error("Unavailable");
        return replace("data:image/jpeg;name=beans.jpg;base64,aW1hZ2U=");
      };
      return file;
    };
    const failed = await importWxr(app, xml, { lang: "en", downloadMedia: true });
    assertEquals(failed.missingMedia, [oldId]);
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM file`), 2);
    fail = false;
    const success = await importWxr(app, xml, { lang: "en", downloadMedia: true });
    assertEquals(success.media, 1);
    assertEquals(success.missingMedia, []);
    const target = await app.db.row`SELECT file_id, title, alt, caption, description FROM wp_file_meta WHERE file_id != ${source.id}`;
    assert(target);
    const { file_id, ...result } = target;
    assertEquals(result, meta);
    assertEquals(await getPageFields(app, success.pageIds[0], group.key), values(String(file_id)));
  });
});

test("wp.acf: admin WXR export checks inherited gallery access as a guest", async () => {
  await withWpApp(["wp.acf", "wp.import"], async app => {
    await app.settings.core.url("https://example.test/");
    const admin = Number(await app.db.table("usr").insert({ username: "owner@example.test", active: true, superuser: true }));
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, visible: true });
    const draft = await root.createChild({ access: 0 });
    const visible = await page.addFile(await app.dbFiles.add(new File(["visible"], "public.jpg")), "public");
    const hidden = await draft.addFile(await app.dbFiles.add(new File(["hidden"], "hidden.jpg")), "hidden");
    await importDefinitions(app, { key: "group_images", title: "Images", fields: [
      { key: "field_images", type: "gallery", label: "Gallery", name: "images" },
    ] });
    await setPageFields(app, page.id, "group_images", { images: [visible.id, hidden.id] });
    await runAs(app, admin, "test", async () => {
      assert(await hidden.access());
      const before = await app.db.one`SELECT count(*) FROM sess`;
      const xml = await exportAcfWxr(app, "en");
      assertEquals(await app.db.one`SELECT count(*) FROM sess`, before);
      assertStringIncludes(xml, "public.jpg");
      assert(!xml.includes("hidden.jpg"));
      assertEquals((unserialize(parseWxr(xml)[0].meta.images) as string[]).length, 1);
    });
  });
});

test("cms.cont.wp.menu: a group at the top moves, and goes with what is below it", async () => {
  await withWpApp(["cms.cont.wp.menu"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const admin = Number(await app.db.table("usr").insert({ username: "admin", active: true, superuser: true }));
    const menu = await (await cms(app).node(1)).createCont({ module: "cms.cont.wp.menu" });
    menu.settings.items(JSON.stringify([{ label: "A", children: [{ label: "A1" }, { label: "A2" }] }, { label: "B" }]));
    await runAs(app, admin, "test", async () => {
      const ctx = getCtx();
      cmsCtx(ctx).editmode = 1;
      const act = async (vars: Record<string, string>) => {
        await menuBlock.node.render(menu, { ctx, vars });
        return JSON.parse(String(menu.settings.items())).map((i: { label: string; children?: { label: string }[] }) => i.label + (i.children ?? []).map((c) => c.label));
      };
      assertEquals(await act({ menu_move: "down|0" }), ["B", "AA1,A2"]);
      assertEquals(await act({ menu_move: "up|1:1" }), ["B", "AA2,A1"]);
      assertEquals(await act({ menu_del: "1:0" }), ["B", "AA1"]);
      assertEquals(await act({ menu_del: "1" }), ["B"]);
    });
  });
});

test("wp.seo: below a path, addresses name the folder once; a search page added later is announced", async () => {
  await withWpApp(["wp.seo"], async (app) => {
    await app.settings.core.url("https://example.test/app/");
    await app.settings.identity.name("Example Corp");
    const page = await (await cms(app).node(1)).createChild({ access: 1, searchable: true });
    await page.title("en", "About Us");
    const url = `https://example.test/app/${await page.urlSeo("en")}`;
    const load = async () => (await app.handle(new Request(url), "/app/")).text();
    const html = await load();
    assert(new RegExp(`rel=["']?canonical["']? href="${RegExp.escape(url)}"`).test(html));
    assertEquals((html.match(/rel=["']?canonical["']?/gi) ?? []).length, 1);
    assertStringIncludes(html, '"url":"https://example.test/app/"');
    assert(!html.includes("SearchAction"));
    await app.modules.install(new URL("../../module/cms.cont.search/plugin.ts", import.meta.url).href, "cms.cont.search");
    await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.search" });
    assertStringIncludes(await load(), "SearchAction");
  });
});

test("wp.taxonomy: names in any script get a slug of their own", async () => {
  await withWpApp(["wp.taxonomy"], async (app) => {
    const ids = [];
    for (const name of ["Новости", "Спорт", "新闻", "Käse & Brot"]) ids.push(await ensureTerm(app, "category", name));
    assertEquals(new Set(ids).size, 4);
    assertEquals(await app.db.col`SELECT slug FROM wp_term ORDER BY id`, ["новости", "спорт", "新闻", "kase-brot"]);
    await assignTerm(app, 1, await ensureTerm(app, "Käse_Art", "Hart"));
    assertEquals((await termsOfPage(app, 1, "Käse_Art")).map((term) => term.taxonomy), [taxonomySlug("Käse_Art")]);
  });
});

test("wp.shop_extras: a canceled order takes only the groups no other paid order gives", async () => {
  await withWpApp(["wp.shop_extras"], async (app) => {
    const { db } = app;
    const usr_id = Number(await db.table("usr").insert({ username: "ann", active: true }));
    const [both, one] = [Number(await db.table("grp").insert({ name: "both" })), Number(await db.table("grp").insert({ name: "one" }))];
    for (const id of [10, 11]) {
      await db.table("page").insert({ id, name: "P" + id, access: 1 });
      await db.table("shop_product").insert({ id, price: 100 });
      await db.table("wp_product_group").insert({ product_id: id, grp_id: both });
    }
    await db.table("wp_product_group").insert({ product_id: 11, grp_id: one });
    const buy = async (product_id: number) => {
      const id = await db.table("shop_order").insert({ usr_id, status: "ordered" });
      await db.table("shop_order_line").insert({ order_id: id, product_id, quantity: 1 });
      const order = (await db.table("shop_order").get<Order>(id))!;
      return order.setStatus("paid");
    };
    const grps = async () => (await db.col`SELECT grp_id FROM usr_grp WHERE usr_id = ${usr_id} ORDER BY grp_id`).map(Number);
    const [first, second] = [await buy(10), await buy(11)];
    await db.flush();
    assertEquals(await grps(), [both, one]);
    await second.cancel();
    assertEquals(await grps(), [both]);
    await db.flush();
    await first.cancel();
    assertEquals(await grps(), []);
  }, ["cms.shop"]);
});

test("cms.cont.wp.taxonomy: any page number in the address answers", async () => {
  await withWpApp(["wp.taxonomy", "cms.cont.wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1 });
    await page.title("en", "Topics");
    await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.wp.taxonomy", settings: { mode: "archive" } });
    const url = `https://example.test/${await page.urlSeo("en")}`;
    for (const n of ["1", "1.55", "Infinity", "1e30", "x"]) {
      const res = await app.fetch(new Request(`${url}?wp_page=${n}`));
      assertEquals([n, res.status], [n, 200]);
      assertStringIncludes(await res.text(), "wp-taxonomy-archive");
    }
  });
});

test("wp.import: static front page, tagline, replaceSite flag, unescaped terms, internal links", async () => {
  const wxr = `<rss><channel><title>Ruderclub</title><description>Rudersport seit 1954</description><link>http://old.test</link>
    <item><title>Willkommen</title><link>http://old.test/</link><wp:post_id>10</wp:post_id>
      <wp:post_name>startseite</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <content:encoded><![CDATA[<p><a href="http://old.test/ueber-uns/">Über uns</a> <a href="http://old.test">Home</a> <a href="https://ext.test/">Ext</a></p>]]></content:encoded>
    </item>
    <item><title>Über uns</title><link>http://old.test/ueber-uns/</link><wp:post_id>11</wp:post_id>
      <wp:post_name>ueber-uns</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <content:encoded><![CDATA[<p>Verein</p>]]></content:encoded>
    </item>
    <item><title>Bericht</title><link>http://old.test/bericht/</link><wp:post_id>12</wp:post_id>
      <wp:post_name>bericht</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
      <category domain="category" nicename="jugend-ausbildung"><![CDATA[Jugend &amp; Ausbildung]]></category>
      <content:encoded><![CDATA[<p>Text</p>]]></content:encoded>
    </item>
    <item><title></title><wp:post_id>20</wp:post_id><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status><wp:menu_order>1</wp:menu_order>
      <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value><![CDATA[post_type]]></wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value><![CDATA[10]]></wp:meta_value></wp:postmeta>
    </item>
  </channel></rss>`;

  // Default (replaceSite: false): existing home page & menu items stay untouched, tagline imports into identity.description
  await withWpApp(["wp.import", "wp.redirects", "wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const root = await cms(app).node(1);
    const starterHome = await root.createChild({ access: 1, visible: true });
    await starterHome.title("de", "Startseite");
    const account = await root.createChild({ access: 1, visible: true });
    await account.title("de", "Mein Konto");
    await app.db.table("page_redirect").insert({ request: "", redirect: String(starterHome.id) });

    const { pageIds: [homeId, , postId] } = await importWxr(app, wxr, { lang: "de" });
    assertEquals(await app.settings.identity.description, "Rudersport seit 1954");
    assertEquals(!!(await cms(app).node(starterHome.id)).vs.visible, true);
    assertEquals(!!(await cms(app).node(account.id)).vs.visible, true);
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${""}`, String(starterHome.id));
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"startseite/"}`, String(homeId));

    const flex = await (await cms(app).node(homeId)).cont("main", "cms.cont.flexible");
    const [section] = [...(await flex.conts()).values()];
    const html = String(await (await (await section.cont("main", "cms.cont.text")).text("main")).lang("de").get());
    assertStringIncludes(html, 'href="/ueber-uns/"');
    assertStringIncludes(html, 'href="/"');
    assertStringIncludes(html, 'href="https://ext.test/"');
    assert(!html.includes("http://old.test"));

    assertEquals((await termsOfPage(app, postId)).map((t) => t.name), ["Jugend & Ausbildung"]);
  });

  // Full-site migration (replaceSite: true): WP front page & menu take over, starter home & Mein Konto hidden
  await withWpApp(["wp.import", "wp.redirects", "wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const root = await cms(app).node(1);
    const starterHome = await root.createChild({ access: 1, visible: true });
    await starterHome.title("de", "Startseite");
    const account = await root.createChild({ access: 1, visible: true });
    await account.title("de", "Mein Konto");
    await app.db.table("page_redirect").insert({ request: "", redirect: String(starterHome.id) });

    const { pageIds: [homeId] } = await importWxr(app, wxr, { lang: "de", replaceSite: true });
    assertEquals(!!(await cms(app).node(starterHome.id)).vs.visible, false);
    assertEquals(!!(await cms(app).node(account.id)).vs.visible, false);
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${""}`, String(homeId));
    assertEquals(await (await cms(app).node(homeId)).urlSeo("de"), "de/startseite");
  });
});

test("wp.import: nested pages keep hierarchical URLs and decode UTF-8 slugs without bogus redirects", async () => {
  await withWpApp(["wp.import", "wp.redirects"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const wxr = `<rss><channel><title>Verein</title><link>http://old.test</link>
      <item><title>Über uns</title><link>http://old.test/ueber-uns/</link><wp:post_id>1</wp:post_id>
        <wp:post_name>ueber-uns</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Parent</p>]]></content:encoded>
      </item>
      <item><title>Vorstand</title><link>http://old.test/ueber-uns/vorstand/</link><wp:post_id>2</wp:post_id>
        <wp:post_parent>1</wp:post_parent><wp:post_name>vorstand</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Child</p>]]></content:encoded>
      </item>
      <item><title>Frühlingsfest</title><link>http://old.test/fr%C3%BChlingsfest/</link><wp:post_id>3</wp:post_id>
        <wp:post_name>fr%c3%bchlingsfest</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Fest</p>]]></content:encoded>
      </item>
    </channel></rss>`;

    const { pageIds: [parentId, childId, postId] } = await importWxr(app, wxr, { lang: "de" });
    assertEquals(await (await cms(app).node(parentId)).urlSeo("de"), "de/ueber-uns");
    assertEquals(await (await cms(app).node(childId)).urlSeo("de"), "de/ueber-uns/vorstand");
    assertEquals(await (await cms(app).node(postId)).urlSeo("de"), "de/frühlingsfest");
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"de/ueber-uns/"}`, undefined);
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"ueber-uns/vorstand/"}`, String(childId));
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"frühlingsfest/"}`, String(postId));

    const res = await app.fetch(new Request("https://new.test/fr%C3%BChlingsfest/"));
    assertEquals(res.status, 301);
    assertEquals(decodeURIComponent(new URL(res.headers.get("location")!).pathname), "/de/frühlingsfest");
  });
});

test("wp.import: uploadsDir imports local attachments and blocks path traversal", async () => {
  await withWpApp(["wp.import", "wp.media"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const dir = await fs.tempDir();
    try {
      await fs.mkdir(`${dir}/2026/12`);
      await fs.write(`${dir}/2026/12/statuten.pdf`, "%PDF-1.4\n%%EOF\n");
      const wxr = `<rss><channel><title>Verein</title><link>http://old.test</link>
        <item><title>Statuten</title><wp:post_id>50</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>http://old.test/wp-content/uploads/2026/12/statuten.pdf</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[2026/12/statuten.pdf]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Escape</title><wp:post_id>51</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>http://old.test/wp-content/uploads/etc/passwd</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[../../../../etc/passwd]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Docs</title><wp:post_id>52</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[<p><a href="http://old.test/wp-content/uploads/2026/12/statuten.pdf">PDF</a></p>]]></content:encoded>
        </item>
      </channel></rss>`;

      const res = await importWxr(app, wxr, { lang: "en", uploadsDir: dir });
      assertEquals(res.media, 1);
      const flex = await (await cms(app).node(res.pageIds[0])).cont("main", "cms.cont.flexible");
      const [section] = [...(await flex.conts()).values()];
      const html = String(await (await (await section.cont("main", "cms.cont.text")).text("main")).lang("en").get());
      assert(!html.includes("http://old.test"));
      assertStringIncludes(html, "statuten.pdf");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  });
});

test("wp.redirects: untitled placeholder URLs do not create auto-redirects", async () => {
  await withWpApp(["wp.redirects"], async (app) => {
    const root = await cms(app).node(1);
    const parent = await root.createChild({ access: 1, visible: true });
    await parent.title("en", "Club");
    const child = await parent.createChild({ access: 1, visible: true });
    await child.title("en", "Board");
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"en/club/"}`, undefined);
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${`en/-en${parent.id}`}`, undefined);
  });
});

test("wp.import: Polylang front page reclaims starter URLs in all languages and redirects language roots", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de,fr,en");
    const root = await cms(app).node(1);
    const starterHome = await root.createChild({ access: 1, visible: true });
    await starterHome.title("de", "Startseite");
    await starterHome.title("fr", "Accueil");
    await starterHome.title("en", "Home");
    await starterHome.urlSet("de", { url: "de/startseite", custom: 1 });
    await starterHome.urlSet("fr", { url: "fr/accueil", custom: 1 });
    await starterHome.urlSet("en", { url: "en/home", custom: 1 });
    await app.db.exec`DELETE FROM page_redirect WHERE request = ${""}`;
    await app.db.table("page_redirect").insert({ request: "", redirect: String(starterHome.id) });

    const wxr = `<rss><channel><title>Bistro</title><link>http://old.test</link>
      <item><title>Startseite</title><link>http://old.test/</link><wp:post_id>10</wp:post_id>
        <wp:post_name>startseite</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Hallo</p>]]></content:encoded>
        <category domain="language" nicename="de"><![CDATA[de]]></category>
        <category domain="post_translations" nicename="pll_home"><![CDATA[pll_home]]></category>
      </item>
      <item><title>Accueil</title><link>http://old.test/fr/accueil/</link><wp:post_id>11</wp:post_id>
        <wp:post_name>accueil</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Bonjour</p>]]></content:encoded>
        <category domain="language" nicename="fr"><![CDATA[fr]]></category>
        <category domain="post_translations" nicename="pll_home"><![CDATA[pll_home]]></category>
      </item>
      <item><title>Home</title><link>http://old.test/en/home/</link><wp:post_id>12</wp:post_id>
        <wp:post_name>home</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Hello</p>]]></content:encoded>
        <category domain="language" nicename="en"><![CDATA[en]]></category>
        <category domain="post_translations" nicename="pll_home"><![CDATA[pll_home]]></category>
      </item>
    </channel></rss>`;

    const { pageIds: [homeId] } = await importWxr(app, wxr, { lang: "de", replaceSite: true });
    const home = await cms(app).node(homeId);
    assertEquals([await home.urlSeo("de"), await home.urlSeo("fr"), await home.urlSeo("en")], ["de/startseite", "fr/accueil", "en/home"]);
    const frRes = await app.fetch(new Request("https://new.test/fr/"));
    assertEquals(frRes.status, 301);
    assertEquals(new URL(frRes.headers.get("location")!).pathname, "/fr/accueil");
    const enRes = await app.fetch(new Request("https://new.test/en/"));
    assertEquals(enRes.status, 301);
    assertEquals(new URL(enRes.headers.get("location")!).pathname, "/en/home");
  });
});

test("wp.import: Contact Form 7 translations populate labels, options, and submit per language", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,fr");
    const wxr = `<rss><channel><title>Bistro</title><link>http://old.test</link>
      <item><title>Form DE</title><wp:post_id>1</wp:post_id><wp:post_type>wpcf7_contact_form</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_form</wp:meta_key><wp:meta_value><![CDATA[<label>Ihr Name [text* your-name]</label><label>Personen [select* guests "2 Personen" "4 Personen"]</label>[submit "Tisch reservieren"]]]></wp:meta_value></wp:postmeta>
      </item>
      <item><title>Form FR</title><wp:post_id>2</wp:post_id><wp:post_type>wpcf7_contact_form</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_form</wp:meta_key><wp:meta_value><![CDATA[<label>Votre nom [text* your-name]</label><label>Personnes [select* guests "2 personnes" "4 personnes"]</label>[submit "Réserver une table"]]]></wp:meta_value></wp:postmeta>
      </item>
      <item><title>Reservation</title><wp:post_id>10</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[[contact-form-7 id="1" title="Form DE"]]]></content:encoded>
        <category domain="language" nicename="de"><![CDATA[de]]></category>
        <category domain="post_translations" nicename="pll_res"><![CDATA[pll_res]]></category>
      </item>
      <item><title>Réservation</title><wp:post_id>11</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[[contact-form-7 id="2" title="Form FR"]]]></content:encoded>
        <category domain="language" nicename="fr"><![CDATA[fr]]></category>
        <category domain="post_translations" nicename="pll_res"><![CDATA[pll_res]]></category>
      </item>
    </channel></rss>`;

    const { pageIds: [pageId] } = await importWxr(app, wxr, { lang: "de" });
    const flex = await (await cms(app).node(pageId)).cont("main", "cms.cont.flexible");
    const sections = [...(await flex.conts()).values()];
    let form;
    for (const s of sections) {
      const f = [...(await s.conts()).values()].find((c) => c.vs.module === "cms.cont.form");
      if (f) { form = f; break; }
    }
    assert(form);
    const fields = await form!.cont("main", "cms.cont.form.fields");
    assertEquals(String(await (await fields.text("name_title")).lang("de").get()), "Ihr Name");
    assertEquals(String(await (await fields.text("name_title")).lang("fr").get()), "Votre nom");
    assertEquals(String(await (await fields.text("guests_options")).lang("fr").get()), "2 personnes\n4 personnes");
    assertEquals(String(await (await form!.text("button_submit")).lang("de").get()), "Tisch reservieren");
    assertEquals(String(await (await form!.text("button_submit")).lang("fr").get()), "Réserver une table");
    const result = await importWxr(app, wxr.replace("<wp:post_id>2", "<wp:post_password>secret</wp:post_password><wp:post_id>2"));
    assert(result.accessConflicts.length > 0);
    const res = await app.fetch(new Request("https://example.test/api/cms/node/" + form!.id + "/html"));
    assertEquals(res.status, 403);
  }, [], ["cms.cont.form", "cms.cont.form.fields"]);
});

test("wp.import: reusable wp_block references become synced multilingual cms.cont.wp.reusable blocks", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.reusable"], async (app) => {
    await app.settings.core.langs("de,fr");
    const wxr = `<rss><channel><title>Bistro</title><link>http://old.test</link>
      <item><title>Hinweis DE</title><wp:post_id>55</wp:post_id><wp:post_name>hinweis</wp:post_name><wp:post_type>wp_block</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Warme Küche ab 11:30</p>]]></content:encoded>
      </item>
      <item><title>Hinweis FR</title><wp:post_id>56</wp:post_id><wp:post_name>remarque</wp:post_name><wp:post_type>wp_block</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Cuisine chaude dès 11h30</p>]]></content:encoded>
      </item>
      <item><title>Start</title><wp:post_id>60</wp:post_id><wp:post_name>start</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Intro DE</p><!-- wp:block {"ref":55} /-->]]></content:encoded>
        <category domain="language" nicename="de"><![CDATA[de]]></category>
        <category domain="post_translations" nicename="pll_s"><![CDATA[pll_s]]></category>
      </item>
      <item><title>Accueil</title><wp:post_id>61</wp:post_id><wp:post_name>accueil</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Intro FR</p><!-- wp:block {"ref":56} /-->]]></content:encoded>
        <category domain="language" nicename="fr"><![CDATA[fr]]></category>
        <category domain="post_translations" nicename="pll_s"><![CDATA[pll_s]]></category>
      </item>
    </channel></rss>`;

    const { pageIds: [pageId] } = await importWxr(app, wxr, { lang: "de" });
    const blockPage = await cms(app).nodeByPath(["system", "reusable", "hinweis"]);
    assert(blockPage && blockPage.exists());
    const rFlex = await blockPage.cont("main", "cms.cont.flexible");
    const [rText] = [...(await rFlex.conts()).values()];
    assertStringIncludes(String(await (await rText.text("main")).lang("de").get()), "Warme Küche ab 11:30");
    assertStringIncludes(String(await (await rText.text("main")).lang("fr").get()), "Cuisine chaude dès 11h30");
    const page = await cms(app).node(pageId);
    const flex = await page.cont("main", "cms.cont.flexible");
    const mods = await Promise.all([...(await flex.conts()).values()].map(async (s) => [...(await s.conts()).values()].map((c) => c.vs.module)));
    assert(mods.flat().includes("cms.cont.wp.reusable"));

    // Older import maps without block IDs clearly report the unmappable protected block by title.
    const update = wxr.replace("<wp:post_id>56", "<wp:post_password>pw</wp:post_password><wp:post_id>56");
    const mapRows = await app.db.query`SELECT * FROM wp_import_map WHERE kind = ${"block"}`;
    await app.db.table("wp_import_map").deleteWhere({ kind: "block" });
    const oldMap = await importWxr(app, update, { lang: "de" });
    assert(oldMap.accessConflicts.some(c => c.title === "Hinweis FR" && c.reason.includes("could not be locked")));

    // With recorded block IDs, the shared library entry is locked directly.
    for (const r of mapRows) await app.db.table("wp_import_map").insert(r);
    const resumed = await importWxr(app, update, { lang: "de" });
    assertEquals(Number((await cms(app).node(blockPage.id)).vs.access), 0);
    assert(resumed.accessConflicts.some(c => c.pageId === blockPage.id));
  });
});

test("wp.import: classic [gallery ids] shortcode expands to figures with rewritten URLs", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const dir = await fs.tempDir();
    try {
      await fs.write(`${dir}/dish.png`, "\x89PNG\r\n\x1a\n");
      const wxr = `<rss><channel><title>Bistro</title><link>http://old.test</link>
        <item><title>Dish</title><wp:post_id>48</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>http://old.test/wp-content/uploads/dish.png</wp:attachment_url>
          <excerpt:encoded><![CDATA[Fresh dish]]></excerpt:encoded>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[dish.png]]></wp:meta_value></wp:postmeta>
          <wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value><![CDATA[Dish photo]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Gallery</title><wp:post_id>70</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[[gallery ids="48"]]]></content:encoded>
        </item>
      </channel></rss>`;

      const { pageIds: [pageId] } = await importWxr(app, wxr, { lang: "en", uploadsDir: dir });
      const flex = await (await cms(app).node(pageId)).cont("main", "cms.cont.flexible");
      const [section] = [...(await flex.conts()).values()];
      const html = String(await (await (await section.cont("main", "cms.cont.text")).text("main")).lang("en").get());
      assert(!html.includes("[gallery"));
      assertStringIncludes(html, 'class="wp-block-gallery has-nested-images"');
      assertStringIncludes(html, 'class="wp-block-image size-thumbnail"');
      assertStringIncludes(html, 'alt="Dish photo"');
      assertStringIncludes(html, "<figcaption>Fresh dish</figcaption>");
      assert(!html.includes("http://old.test"));
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  });
});

test("wp.seo: does not duplicate hreflang x-default when cms.seo already emits it", async () => {
  await withWpApp(["wp.seo"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de,fr");
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true, searchable: true });
    await page.title("de", "Test");
    await page.title("fr", "Test FR");
    const html = await (await app.fetch(new Request(`https://new.test/${await page.urlSeo("de")}`))).text();
    const matches = html.match(/hreflang=["']?x-default["']?/gi) ?? [];
    assertEquals(matches.length, 1);
  });
});

test("wp.import: block layout CSS is only injected on pages containing wp-block-*", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
      <item><title>Plain</title><wp:post_id>1</wp:post_id><wp:post_name>plain</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>No blocks here.</p>]]></content:encoded>
      </item>
      <item><title>Columns</title><wp:post_id>2</wp:post_id><wp:post_name>columns</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<div class="wp-block-columns"><div class="wp-block-column"><p>Col 1</p></div></div>]]></content:encoded>
      </item>
    </channel></rss>`;
    const { pageIds: [plainId, colsId] } = await importWxr(app, wxr, { lang: "en" });
    const plainHtml = await (await app.fetch(new Request(`https://new.test/${await (await cms(app).node(plainId)).urlSeo("en")}`))).text();
    const colsHtml = await (await app.fetch(new Request(`https://new.test/${await (await cms(app).node(colsId)).urlSeo("en")}`))).text();
    assert(!plainHtml.includes(".wp-block-columns{"));
    assertStringIncludes(colsHtml, ".wp-block-columns{");
  });
});

test("wp.import: hides unknown shortcodes for visitors, keeps them editable for editors, and lists them by page", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
      <item><title>Hours</title><wp:post_id>1</wp:post_id><wp:post_name>hours</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Open: [bistro_hours]</p><p>[special_menu day="mon"]</p><p>Keep <code>[ignored_code]</code></p>]]></content:encoded>
      </item>
      <item><title>Clean</title><wp:post_id>2</wp:post_id><wp:post_name>clean</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Plain text [1] [Note].</p>]]></content:encoded>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "en" });
    const [hoursId, cleanId] = res.pageIds;
    assertEquals(res.unknownShortcodes, [{ pageId: hoursId, title: "Hours", shortcodes: ["[special_menu]"] }]);
    const hoursPage = await cms(app).node(hoursId);
    const flex = await hoursPage.cont("main", "cms.cont.flexible");
    const [section] = [...(await flex.conts()).values()];
    const textNode = await section.cont("main", "cms.cont.text");
    const stored = String(await (await textNode.text("main")).lang("en").get());
    assertStringIncludes(stored, 'Open: [bistro_hours]');
    assertStringIncludes(stored, '<span class="wp-shortcode">[special_menu day="mon"]</span>');

    // Public visitors never see unknown shortcodes (while <code> and normal brackets stay).
    const hoursUrl = `https://new.test/${await hoursPage.urlSeo("en")}`;
    const publicHtml = await (await app.fetch(new Request(hoursUrl))).text();
    assertStringIncludes(publicHtml, "[bistro_hours]");
    assert(!publicHtml.includes("[special_menu"));
    assert(!publicHtml.includes("<p></p>"));
    assertStringIncludes(publicHtml, "<code>[ignored_code]</code>");
    const cleanHtml = await (await app.fetch(new Request(`https://new.test/${await (await cms(app).node(cleanId)).urlSeo("en")}`))).text();
    assertStringIncludes(cleanHtml, "Plain text [1] [Note].");

    // Editors in edit mode see the marker and its highlight CSS so they can find and replace it.
    const admin = Number(await app.db.table("usr").insert({ username: "editor@new.test", active: true, superuser: true }));
    const editHtml = await runAs(app, admin, "test", async () => {
      const ctx = getCtx();
      cmsCtx(ctx).mainNode = hoursPage;
      cmsCtx(ctx).editmode = 1;
      ctx.res.html.content = String(await hoursPage.html());
      await app.fire("html-ready", { ctx });
      return ctx.res.html.content + [...ctx.res.html.inlineStyles].join("\n");
    });
    assertStringIncludes(editHtml, "contenteditable");
    assertStringIncludes(editHtml, "[bistro_hours]");
    assertStringIncludes(editHtml, '[special_menu day="mon"]');
    assertStringIncludes(editHtml, "[contenteditable] .wp-shortcode{");

    // If an editor replaces the shortcode text inside the span, visitors see the replacement.
    await textNode.text("main", "en", '<p>Open: <span class="wp-shortcode">Tue-Sat 11:30-22:00</span></p>');
    const replacedHtml = await (await app.fetch(new Request(hoursUrl))).text();
    assertStringIncludes(replacedHtml, "Tue-Sat 11:30-22:00");
  });
});

test("wp.import: reports unconfigured export languages without enabling them", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de");
    const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
      <item><title>Start</title><wp:post_id>1</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Hallo</p>]]></content:encoded>
        <category domain="language" nicename="de"><![CDATA[de]]></category>
      </item>
      <item><title>Accueil</title><wp:post_id>2</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Bonjour</p>]]></content:encoded>
        <category domain="language" nicename="fr"><![CDATA[fr]]></category>
      </item>
      <item><title>Home</title><wp:post_id>3</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Hello</p>]]></content:encoded>
        <category domain="language" nicename="en"><![CDATA[en]]></category>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "de" });
    assertEquals(res.unconfiguredLangs, ["en", "fr"]);
    assertEquals(app.languages.all, ["de"]);
  });
});

test("wp.import: WooCommerce draft/hidden products, replaceSite, gallery, stock, reviews, category hierarchy, checkout redirect, and custom tax classes", async () => {
  await withWpApp(["wp.import", "wp.shop_extras", "cms.cont.wp.reviews"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const root = await cms(app).node(1);
    const shopPage = await root.createChild({ access: 1, visible: true });
    await shopPage.title("de", "Shop");
    const cat = await (await (await shopPage.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.category");
    const sample = await cat.createCont({ module: "cms.cont.shop.product", access: 1, visible: true });
    await sample.title("de", "Beispielprodukt");
    await app.db.table("shop_product").ensure({ id: sample.id, price: 1900 });

    const cartPage = await root.createChild({ access: 1, visible: true });
    await cartPage.title("de", "Warenkorb");
    await (await (await cartPage.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.cart");
    const checkoutPage = await cartPage.createChild({ access: 1, visible: false });
    await checkoutPage.title("de", "Kasse");
    await (await (await checkoutPage.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.shop.address");

    const dir = await fs.tempDir();
    try {
      await fs.write(`${dir}/main.png`, "\x89PNG\r\n\x1a\n");
      await fs.write(`${dir}/gal.png`, "\x89PNG\r\n\x1a\n");
      const meta = (pairs: Record<string, string>) => Object.entries(pairs)
        .map(([k, v]) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`).join("");
      const wxr = `<rss><channel><title>Alpenwerk</title><link>https://old.test</link>
        <wp:term><wp:term_id>10</wp:term_id><wp:term_taxonomy>product_cat</wp:term_taxonomy><wp:term_slug>gear</wp:term_slug><wp:term_parent/><wp:term_name><![CDATA[Ausrüstung]]></wp:term_name><wp:term_description><![CDATA[Alle Geräte]]></wp:term_description></wp:term>
        <wp:term><wp:term_id>11</wp:term_id><wp:term_taxonomy>product_cat</wp:term_taxonomy><wp:term_slug>bottles</wp:term_slug><wp:term_parent>gear</wp:term_parent><wp:term_name><![CDATA[Flaschen]]></wp:term_name><wp:term_description><![CDATA[Trinkflaschen]]></wp:term_description></wp:term>
        <item><title>Main</title><wp:post_id>100</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>https://old.test/wp-content/uploads/main.png</wp:attachment_url>
          ${meta({ _wp_attached_file: "main.png", _wp_attachment_image_alt: "Main alt" })}
        </item>
        <item><title>Gal</title><wp:post_id>101</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>https://old.test/wp-content/uploads/gal.png</wp:attachment_url>
          <excerpt:encoded><![CDATA[Detail shot]]></excerpt:encoded>
          ${meta({ _wp_attached_file: "gal.png", _wp_attachment_image_alt: "Gal alt" })}
        </item>
        <item><title>Kasse</title><link>https://old.test/kasse/</link><wp:post_id>2</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[[woocommerce_checkout]]]></content:encoded>
        </item>
        <item><title>Flasche</title><link>https://old.test/produkt/flasche/</link><wp:post_id>20</wp:post_id><wp:post_name>flasche</wp:post_name><wp:post_type>product</wp:post_type><wp:status>publish</wp:status>
          <category domain="product_cat" nicename="bottles"><![CDATA[Flaschen]]></category>
          ${meta({ _price: "29.50", _thumbnail_id: "100", _product_image_gallery: "101", _tax_class: "reduzierter-satz", _manage_stock: "no", _stock_status: "outofstock" })}
          <wp:comment><wp:comment_id>1</wp:comment_id><wp:comment_author>Lukas</wp:comment_author><wp:comment_content>Top!</wp:comment_content><wp:comment_approved>1</wp:comment_approved><wp:comment_type>review</wp:comment_type>
            <wp:commentmeta><wp:meta_key>rating</wp:meta_key><wp:meta_value>5</wp:meta_value></wp:commentmeta>
          </wp:comment>
          <wp:comment><wp:comment_id>2</wp:comment_id><wp:comment_author>Spammer</wp:comment_author><wp:comment_content>Hidden</wp:comment_content><wp:comment_approved>0</wp:comment_approved><wp:comment_type>review</wp:comment_type>
            <wp:commentmeta><wp:meta_key>rating</wp:meta_key><wp:meta_value>1</wp:meta_value></wp:commentmeta>
          </wp:comment>
        </item>
        <item><title>Geheim</title><link>https://old.test/produkt/geheim/</link><wp:post_id>21</wp:post_id><wp:post_name>geheim</wp:post_name><wp:post_type>product</wp:post_type><wp:status>draft</wp:status>
          ${meta({ _price: "99" })}
        </item>
        <item><title>Prototyp</title><link>https://old.test/produkt/prototyp/</link><wp:post_id>22</wp:post_id><wp:post_name>prototyp</wp:post_name><wp:post_type>product</wp:post_type><wp:status>publish</wp:status>
          <category domain="product_visibility" nicename="exclude-from-catalog"><![CDATA[exclude-from-catalog]]></category>
          <category domain="product_visibility" nicename="exclude-from-search"><![CDATA[exclude-from-search]]></category>
          ${meta({ _price: "240" })}
        </item>
      </channel></rss>`;

      const res = await importWxr(app, wxr, { lang: "de", uploadsDir: dir, replaceSite: true });
      assertEquals(res.products, 3);
      assertEquals(res.comments, 2);
      assertEquals(res.customTaxClasses, ["reduzierter-satz"]);

      // Hierarchical product_cat preserved
      const gear = await app.db.row`SELECT id, parent_id, description FROM wp_term WHERE taxonomy = ${"product-cat"} AND slug = ${"gear"}`;
      const bottles = await app.db.row`SELECT id, parent_id, description FROM wp_term WHERE taxonomy = ${"product-cat"} AND slug = ${"bottles"}`;
      assertEquals(Number(bottles?.parent_id), Number(gear?.id));
      assertEquals(String(bottles?.description), "Trinkflaschen");

      // Checkout redirect works even when nested under Cart
      assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"kasse/"}`, String(checkoutPage.id));

      // Shop listing shows Flasche, hides starter sample, draft, and catalog-hidden product; no reviews box on listing
      const shopHtml = await (await app.fetch(new Request(`https://new.test/${await shopPage.urlSeo("de")}`))).text();
      assertStringIncludes(shopHtml, "Flasche");
      assert(!shopHtml.includes("Beispielprodukt"));
      assert(!shopHtml.includes("Geheim"));
      assert(!shopHtml.includes("Prototyp"));
      assert(!shopHtml.includes("wp-reviews"));

      // Single product page shows gallery, approved review (not pending), and out-of-stock (stock=0)
      const flascheRes = await app.fetch(new Request("https://new.test/produkt/flasche/"));
      assertEquals(flascheRes.status, 301);
      const flascheHtml = await (await app.fetch(new Request(new URL(flascheRes.headers.get("location")!, "https://new.test/").href))).text();
      assertStringIncludes(flascheHtml, 'class="wp-block-gallery has-nested-images"');
      assertStringIncludes(flascheHtml, "Detail shot");
      assertStringIncludes(flascheHtml, "Lukas");
      assertStringIncludes(flascheHtml, "Bewertung schreiben");
      assert(!flascheHtml.includes("Spammer"));
      const flascheId = Number(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ${"produkt/flasche/"}`);
      assertEquals(Number(await app.db.one`SELECT stock FROM shop_product WHERE id = ${flascheId}`), 0);

      // Catalog-hidden product is still reachable by its old URL
      const protoRes = await app.fetch(new Request("https://new.test/produkt/prototyp/"));
      assertEquals(protoRes.status, 301);
      const protoPage = await app.fetch(new Request(new URL(protoRes.headers.get("location")!, "https://new.test/").href));
      assertEquals(protoPage.status, 200);
      assertStringIncludes(await protoPage.text(), "Prototyp");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  }, ["cms.shop", "cms.shop.stock", "cms.cont.shop.category", "cms.cont.shop.product", "cms.cont.shop.cart", "cms.cont.shop.address"]);
});

test("wp.import: optional productCategoryBase redirects old category URLs to the shop", async () => {
  await withWpApp(["wp.import", "wp.redirects"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const wxr = `<rss><channel><title>Shop</title><link>https://old.test</link>
      <item><title>Mütze</title><link>https://old.test/produkt/muetze/</link><wp:post_id>10</wp:post_id><wp:post_name>muetze</wp:post_name><wp:post_type>product</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_price</wp:meta_key><wp:meta_value><![CDATA[25]]></wp:meta_value></wp:postmeta>
      </item>
    </channel></rss>`;

    // Empty base → no redirect rule created
    await importWxr(app, wxr, { lang: "de", productCategoryBase: "  " });
    assertEquals(Number(await app.db.one`SELECT count(*) FROM wp_redirect_rule`), 0);

    // Configured base → old category and subcategory URLs redirect 301 to the shop page
    await importWxr(app, wxr, { lang: "de", productCategoryBase: "/produkt-kategorie/" });
    const shopCat = await cms(app).nodeByModule("cms.cont.shop.category");
    const shopUrl = await (await shopCat!.page()).urlSeo("de");
    const r1 = await app.fetch(new Request("https://new.test/produkt-kategorie/bekleidung/"));
    assertEquals(r1.status, 301);
    assertEquals(r1.headers.get("location"), `/${shopUrl}`);
    const r2 = await app.fetch(new Request("https://new.test/produkt-kategorie/bekleidung/muetzen/"));
    assertEquals(r2.status, 301);
    assertEquals(r2.headers.get("location"), `/${shopUrl}`);
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("wp.import: Elementor widgets (accordions, tabs, icon-list, cards, galleries, CF7 shortcode, columns) and skippedWidgets", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const dir = await fs.tempDir();
    try {
      await fs.write(`${dir}/a.png`, "\x89PNG\r\n\x1a\n");
      await fs.write(`${dir}/b.png`, "\x89PNG\r\n\x1a\n");
      const elData = JSON.stringify([
        {
          id: "s1", elType: "section", settings: {}, elements: [
            {
              id: "c1", elType: "column", settings: {}, elements: [
                { id: "w1", elType: "widget", widgetType: "image-box", settings: { image: { id: 10, url: "https://old.test/wp-content/uploads/a.png" }, title_text: "Küchen", description_text: "Massgefertigt", link: { url: "https://old.test/kontakt/" }, title_size: "h3" } },
              ],
            },
            {
              id: "c2", elType: "column", settings: {}, elements: [
                { id: "w2", elType: "widget", widgetType: "icon-box", settings: { title_text: "Service", description_text: "Schnelle Hilfe", link: { url: "https://old.test/kontakt/" } } },
              ],
            },
          ],
        },
        {
          id: "s2", elType: "container", settings: { flex_direction: "row" }, elements: [
            { id: "k1", elType: "container", settings: {}, elements: [{ id: "w3", elType: "widget", widgetType: "icon-list", settings: { icon_list: [{ text: "30 Jahre" }, { text: "Holz", link: { url: "https://old.test/kontakt/" } }] } }] },
            { id: "k2", elType: "container", settings: {}, elements: [{ id: "w4", elType: "widget", widgetType: "counter", settings: { ending_number: 480, suffix: "+", title: "Projekte" } }] },
          ],
        },
        {
          id: "s3", elType: "section", settings: {}, elements: [{
            id: "c3", elType: "column", settings: {}, elements: [
              { id: "w5", elType: "widget", widgetType: "accordion", settings: { tabs: [{ tab_title: "Dauer?", tab_content: "<p>6 Wochen</p>" }] } },
              { id: "w6", elType: "widget", widgetType: "tabs", settings: { tabs: [{ tab_title: "Eiche", tab_content: "<p>Geölt</p>" }] } },
              { id: "w7", elType: "widget", widgetType: "image-gallery", settings: { wp_gallery: [{ id: 10, url: "https://old.test/wp-content/uploads/a.png" }, { id: 11, url: "https://old.test/wp-content/uploads/b.png" }] } },
              { id: "w8", elType: "widget", widgetType: "testimonial", settings: { testimonial_image: { id: 10 }, testimonial_content: "Super!", testimonial_name: "Meier", testimonial_job: "Murten" } },
              { id: "w9", elType: "widget", widgetType: "alert", settings: { alert_title: "Ferien", alert_description: "August" } },
              { id: "w10", elType: "widget", widgetType: "shortcode", settings: { shortcode: '[contact-form-7 id="50" title="Anfrage"]' } },
              { id: "w11", elType: "widget", widgetType: "google_maps", settings: { address: "Bahnhofstrasse 12" } },
              { id: "w12", elType: "widget", widgetType: "spacer", settings: {} },
            ],
          }],
        },
      ]);
      const wxr = `<rss><channel><title>Keller</title><link>https://old.test</link>
        <item><title>A</title><wp:post_id>10</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>https://old.test/wp-content/uploads/a.png</wp:attachment_url>
          <excerpt:encoded><![CDATA[Caption A]]></excerpt:encoded>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[a.png]]></wp:meta_value></wp:postmeta>
          <wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value><![CDATA[Alt A]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>B</title><wp:post_id>11</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>https://old.test/wp-content/uploads/b.png</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[b.png]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Anfrage</title><wp:post_id>50</wp:post_id><wp:post_type>wpcf7_contact_form</wp:post_type><wp:status>publish</wp:status>
          <wp:postmeta><wp:meta_key>_form</wp:meta_key><wp:meta_value><![CDATA[Name [text* your-name] [submit "Senden"]]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Baukasten</title><link>https://old.test/baukasten/</link><wp:post_id>1</wp:post_id><wp:post_name>baukasten</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <wp:postmeta><wp:meta_key>_elementor_edit_mode</wp:meta_key><wp:meta_value><![CDATA[builder]]></wp:meta_value></wp:postmeta>
          <wp:postmeta><wp:meta_key>_elementor_data</wp:meta_key><wp:meta_value><![CDATA[${elData}]]></wp:meta_value></wp:postmeta>
        </item>
      </channel></rss>`;

      const res = await importWxr(app, wxr, { lang: "de", uploadsDir: dir });
      assertEquals(res.skippedWidgets, [{ pageId: res.pageIds[0], title: "Baukasten", widgets: ["google_maps"] }]);
      assertEquals(res.unknownShortcodes, []);
      const html = await (await app.fetch(new Request("https://new.test/de/baukasten"))).text();
      for (const expected of [
        'class="wp-block-columns"', 'class="wp-block-gallery has-nested-images"',
        "Küchen", "Massgefertigt", "Service", "30 Jahre", "480+", "Projekte",
        "<h3>Dauer?</h3>", "6 Wochen", "<h3>Eiche</h3>", "Geölt", "Caption A", "Alt A",
        'class="wp-block-avatar"', 'class="wp-block-image-box"', "Super!", "Meier — Murten", "Ferien", "August", "<form", "Senden", 'href="/kontakt/"',
      ]) assertStringIncludes(html, expected);
      assert(!html.includes("https://old.test"));
      assertEquals(elementorHtml("not json"), "");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  }, [], ["cms.cont.form", "cms.cont.form.fields"]);
});

test("wp.import: classic builder shortcodes ([vc_*], [su_*]) convert cleanly while unknown shortcodes stay reported", async () => {
  const att = new Map([[9, { url: "https://old.test/pic.png", alt: "Foto", caption: "Bildtext" }]]);
  const converted = builderShortcodes(
    '[vc_row][vc_column width="1/2"][vc_column_text]<p>Links</p>[/vc_column_text][vc_btn title="Mehr" link="url:https%3A%2F%2Fold.test%2Fkontakt%2F"][/vc_column]'
    + '[vc_column width="1/2"][vc_single_image image="9" add_caption="yes"][/vc_column][/vc_row][vc_separator]'
    + '[su_tabs][su_tab title="Holz"]<p>Eiche</p>[/su_tab][/su_tabs]'
    + '[su_accordion][su_spoiler title="Pflege"]<p>Ölen</p>[/su_spoiler][/su_accordion]'
    + '[su_note]Hinweis[/su_note][su_button url="https://old.test/kontakt/"]Los[/su_button][keller_rechner]',
    att,
  );
  assertStringIncludes(converted, '<div class="wp-block-columns"><div class="wp-block-column"><p>Links</p>');
  assertStringIncludes(converted, '<a class=btn href="https://old.test/kontakt/">Mehr</a>');
  assertStringIncludes(converted, '<img src="https://old.test/pic.png" alt="Foto"><figcaption>Bildtext</figcaption>');
  assertStringIncludes(converted, "<hr>");
  assertStringIncludes(converted, "<h3>Holz</h3><p>Eiche</p>");
  assertStringIncludes(converted, "<h3>Pflege</h3><p>Ölen</p>");
  assertStringIncludes(converted, "<blockquote><p>Hinweis</p></blockquote>");
  assertStringIncludes(converted, '<a class=btn href="https://old.test/kontakt/">Los</a>');
  assertStringIncludes(converted, "[keller_rechner]");
  assert(!/\[(?:vc|su)_/.test(converted));
});

test("wp.import: custom WordPress menu nests flat subpages under their menu parent", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const wxr = `<rss><channel><title>Site</title><link>https://old.test</link>
      <item><title>Leistungen</title><link>https://old.test/leistungen/</link><wp:post_id>10</wp:post_id><wp:post_name>leistungen</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><content:encoded><![CDATA[<p>Top</p>]]></content:encoded></item>
      <item><title>Innenausbau</title><link>https://old.test/innenausbau/</link><wp:post_id>11</wp:post_id><wp:post_name>innenausbau</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><content:encoded><![CDATA[<p>Sub</p>]]></content:encoded></item>
      <item><title>M1</title><wp:post_id>100</wp:post_id><wp:menu_order>1</wp:menu_order><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value>post_type</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value>10</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_menu_item_parent</wp:meta_key><wp:meta_value>0</wp:meta_value></wp:postmeta>
      </item>
      <item><title>M2</title><wp:post_id>101</wp:post_id><wp:menu_order>2</wp:menu_order><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value>post_type</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value>11</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_menu_item_parent</wp:meta_key><wp:meta_value>100</wp:meta_value></wp:postmeta>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "de" });
    const [topId, subId] = res.pageIds;
    const sub = await cms(app).node(subId);
    assertEquals(Number(sub.vs.basis), topId);
  });
});

test("wp.import: resuming after a mid-import abort creates no duplicate pages, media, products, or comments", async () => {
  await withWpApp(["wp.import", "wp.comments", "wp.media", "wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const dir = await fs.tempDir({ prefix: "qino-wp-resume-" });
    try {
      await fs.write(`${dir}/a.png`, new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
        0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
        0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
        0x42, 0x60, 0x82,
      ]));
      const wxr = `<rss xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>
        <title>Resume</title><link>https://resume.test/</link>
        <item><title>Img A</title><wp:post_id>1</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status><wp:attachment_url>https://resume.test/wp-content/uploads/a.png</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value>a.png</wp:meta_value></wp:postmeta></item>
        <item><title>Post One</title><link>https://resume.test/post-one/</link><wp:post_id>10</wp:post_id><wp:post_name>post-one</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[<p><img src="https://resume.test/wp-content/uploads/a.png?w=300"> https://resume.test/wp-content/uploads/a.png.</p>]]></content:encoded>
          <wp:comment><wp:comment_id>50</wp:comment_id><wp:comment_author>Ada</wp:comment_author><wp:comment_content>Hi</wp:comment_content><wp:comment_approved>1</wp:comment_approved><wp:comment_type>comment</wp:comment_type><wp:comment_parent>0</wp:comment_parent></wp:comment></item>
        <item><title>Prod One</title><link>https://resume.test/produkt/prod-one/</link><wp:post_id>20</wp:post_id><wp:post_name>prod-one</wp:post_name><wp:post_type>product</wp:post_type><wp:status>publish</wp:status>
          <wp:postmeta><wp:meta_key>_price</wp:meta_key><wp:meta_value>19.90</wp:meta_value></wp:postmeta></item>
      </channel></rss>`;

      // Simulate abort after media + posts commit, before products commit
      const origTx = app.db.transaction.bind(app.db);
      let n = 0;
      (app.db as unknown as { transaction: typeof origTx }).transaction = (fn) => {
        if (++n === 4) throw new Error("Simulated mid-import crash");
        return origTx(fn);
      };
      await assertRejects(() => importWxr(app, wxr, { lang: "de", uploadsDir: dir }), Error, "Simulated mid-import crash");
      (app.db as unknown as { transaction: typeof origTx }).transaction = origTx;

      // Resume with the exact same WXR: finishes remaining items without duplicating already-committed media, pages, or comments
      const resumed = await importWxr(app, wxr, { lang: "de", uploadsDir: dir });
      assertEquals(resumed.media, 0);
      assertEquals(resumed.products, 1);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM file WHERE size > 0`), 1);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM wp_comment`), 1);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM shop_product`), 1);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM wp_import_map WHERE kind = ${"page"}`), 1);

      // known media addresses are replaced with a query or a full stop behind them, too
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM text_lang WHERE text LIKE ${"%resume.test/wp-content%"}`), 0);

      // Re-running a completed import adds nothing
      const repeat = await importWxr(app, wxr, { lang: "de", uploadsDir: dir });
      assertEquals([repeat.imported, repeat.products, repeat.media, repeat.comments], [0, 0, 0, 0]);

      // what was moved to the trash is imported again
      const trash = await cms(app).nodeByPath(["system", "trash"]) ?? await (async () => {
        const root = await cms(app).node(1);
        const system = await cms(app).nodeByPath(["system"]) ?? await root.createChild({ name: "system", access: 0 });
        return system.createChild({ name: "trash", access: 0 });
      })();
      await trash.insertBefore(await cms(app).node(repeat.pageIds[0]));
      assertEquals((await importWxr(app, wxr, { lang: "de", uploadsDir: dir })).imported, 1);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM shop_product`), 1);
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("wp_media & wp_comments & wp_posts: SQL pagination and bulk comment update", async () => {
  await withWpApp(["cms.backend.cms.wp_posts", "cms.backend.cms.wp_media", "cms.backend.cms.wp_comments", "wp.comments", "wp.media", "wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const p1 = await root.createChild({ access: 1, visible: true, searchable: true });
    await p1.title("en", "Alpha Searchable");
    const p2 = await root.createChild({ access: 0, visible: false, searchable: false });
    await p2.title("en", "Beta Draft");
    const c1 = Number(await app.db.table("wp_comment").insert({ page_id: p1.id, parent_id: 0, usr_id: 0, author_name: "U1", author_email: "", body: "First", status: "pending", created: 100 }));
    const c2 = Number(await app.db.table("wp_comment").insert({ page_id: p1.id, parent_id: 0, usr_id: 0, author_name: "U2", author_email: "", body: "Second", status: "pending", created: 200 }));
    const admin = Number(await app.db.table("usr").insert({ username: "admin@example.test", active: true, superuser: true }));

    // wp_posts SQL search finds matching title and excludes non-matching
    const postsNode = await cms(app).nodeByModule("cms.backend.cms.wp_posts");
    const postsHtml = await runAs(app, admin, "test", async () => {
      const ctx = getCtx();
      const fakeReq = Object.create(ctx.req, { query: { value: { q: "Alpha" } } });
      return String(await postsBlock.node.render(postsNode!, { ctx: Object.create(ctx, { req: { value: fakeReq } }) }));
    });
    assertStringIncludes(postsHtml, "Alpha Searchable");
    assert(!postsHtml.includes("Beta Draft"));

    // a page that inherits its access from a public one is published, not a draft
    const p3 = await p1.createChild({ access: null, visible: true, searchable: true });
    await p3.title("en", "Gamma Inherited");
    const listed = (status: string) => runAs(app, admin, "test", async () => {
      const ctx = getCtx();
      const fakeReq = Object.create(ctx.req, { query: { value: { status } } });
      return String(await postsBlock.node.render(postsNode!, { ctx: Object.create(ctx, { req: { value: fakeReq } }) }));
    });
    assertStringIncludes(await listed("published"), "Gamma Inherited");
    assert(!(await listed("draft")).includes("Gamma Inherited"));
    // ... and below a locked page it is a draft
    const p4 = await p2.createChild({ access: null, visible: true, searchable: true });
    await p4.title("en", "Delta Locked");
    assertStringIncludes(await listed("draft"), "Delta Locked");
    assert(!(await listed("published")).includes("Delta Locked"));

    // wp_comments bulk update updates all selected IDs in one query
    const commentsNode = await cms(app).nodeByModule("cms.backend.cms.wp_comments");
    const { cms: commentsMod } = await import("../cms.backend.cms.wp_comments/plugin.ts");
    await runAs(app, admin, "test", async () => {
      await commentsMod.node.render(commentsNode!, { ctx: getCtx(), vars: { bulk_apply: 1, bulk_action: "approved", cids: [c1, c2] } });
    });
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM wp_comment WHERE status = ${"approved"}`), 2);

    // wp.media listFiles offset pagination
    const f1 = await app.dbFiles.add();
    await f1.replaceBy("data:text/plain;name=one.txt;base64,MQ==");
    const f2 = await app.dbFiles.add();
    await f2.replaceBy("data:text/plain;name=two.txt;base64,Mg==");
    assertEquals((await listFiles(app, { limit: 1, offset: 0 })).map((r) => Number(r.id)), [f2.id]);
    assertEquals((await listFiles(app, { limit: 1, offset: 1 })).map((r) => Number(r.id)), [f1.id]);

    // wp_media header count excludes unnamed files, matching listFiles()
    const unnamed = await app.dbFiles.add();
    await app.db.exec`UPDATE file SET size = 42, name = ${""} WHERE id = ${unnamed.id}`;
    const mediaNode = await cms(app).nodeByModule("cms.backend.cms.wp_media");
    const { cms: mediaMod } = await import("../cms.backend.cms.wp_media/plugin.ts");
    const mediaHtml = await runAs(app, admin, "test", () => mediaMod.node.render(mediaNode!, { ctx: getCtx() }).then(String));
    assertStringIncludes(mediaHtml, "Media Library (2)");
  });
});

test("wp.import: batch rollback clears CMS cache so retry does not corrupt titles", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.db.exec`CREATE TRIGGER fail_second_map BEFORE INSERT ON wp_import_map
      WHEN NEW.orig_id = 2
      BEGIN SELECT RAISE(ABORT, 'simulated mid-batch failure'); END`;
    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><title>RB</title><link>https://rb.test/</link>
        <item><title>First</title><link>https://rb.test/first/</link><wp:post_id>1</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>first</wp:post_name><content:encoded><![CDATA[<p>Hello</p>]]></content:encoded></item>
        <item><title>Second</title><link>https://rb.test/second/</link><wp:post_id>2</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>second</wp:post_name><content:encoded><![CDATA[<p>World</p>]]></content:encoded></item>
      </channel>
    </rss>`;
    const maxBefore = Number(await app.db.one`SELECT max(id) FROM page`);
    await assertRejects(() => importWxr(app, wxr));
    assertEquals(Boolean((await cms(app).node(maxBefore + 1)).exists()), false);
    await app.db.exec`DROP TRIGGER fail_second_map`;
    const r2 = await importWxr(app, wxr.replace("First", "RealFirst"));
    assertEquals(String(await (await cms(app).node(r2.pageIds[0])).title(app.languages.def) ?? ""), "RealFirst");
  });
});

test("wp.import: Polylang resume fills existing blocks instead of duplicating them", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,en");
    const wxrPart1 = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><title>PLL</title><link>https://pll.test/</link>
        <item><title>Über uns</title><link>https://pll.test/de/ueber-uns/</link><wp:post_id>10</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>ueber-uns</wp:post_name>
          <category domain="language" nicename="de">Deutsch</category><category domain="post_translations" nicename="pll_about">pll_about</category>
          <content:encoded><![CDATA[<p>Hallo Welt</p>]]></content:encoded></item>
      </channel>
    </rss>`;
    const wxrFull = wxrPart1.replace("</channel>", `
        <item><title>About us</title><link>https://pll.test/en/about-us/</link><wp:post_id>11</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>about-us</wp:post_name>
          <category domain="language" nicename="en">English</category><category domain="post_translations" nicename="pll_about">pll_about</category>
          <content:encoded><![CDATA[<p>Hello World</p>]]></content:encoded></item>
      </channel>`);
    const r1 = await importWxr(app, wxrPart1, { lang: "de" });
    await importWxr(app, wxrFull, { lang: "de" });
    const flex = await (await cms(app).node(r1.pageIds[0])).cont("main", "cms.cont.flexible");
    const sections = [...(await flex.conts()).values()];
    assertEquals(sections.length, 1);
    const textBlock = [...(await sections[0].conts()).values()].find((c) => c.vs.module === "cms.cont.text")!;
    assertStringIncludes(String(await (await textBlock.text("main", "de")).get() ?? ""), "Hallo Welt");
    assertStringIncludes(String(await (await textBlock.text("main", "en")).get() ?? ""), "Hello World");
  });
});

test("wp.import: titled() sees pages created earlier in the same import", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await (await cms(app).node(1)).children();
    const wxr = `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><title>Cache</title><link>https://cache.test/</link>
        <item><title>News</title><link>https://cache.test/news/</link><wp:post_id>20</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>news</wp:post_name><content:encoded><![CDATA[<p>Intro</p>]]></content:encoded></item>
        <item><title>News</title><link>https://cache.test/news-empty/</link><wp:post_id>21</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status><wp:post_name>news-empty</wp:post_name><content:encoded><![CDATA[]]></content:encoded></item>
      </channel>
    </rss>`;
    const res = await importWxr(app, wxr);
    assertEquals(res.pageIds.length, 1);
  });
});

test("wp.import: variation resume continues sort order", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const mk = (vars: string) => `<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
      <channel><title>Shop</title><link>https://shop.test/</link>
        <item><title>Shirt</title><link>https://shop.test/product/shirt/</link><wp:post_id>100</wp:post_id><wp:post_type>product</wp:post_type><wp:status>publish</wp:status><wp:post_name>shirt</wp:post_name><content:encoded><![CDATA[<p>Shirt</p>]]></content:encoded><wp:postmeta><wp:meta_key>_price</wp:meta_key><wp:meta_value>20</wp:meta_value></wp:postmeta></item>
        ${vars}
      </channel>
    </rss>`;
    const v = (id: number, label: string) =>
      `<item><title>Shirt - ${label}</title><wp:post_id>${id}</wp:post_id><wp:post_parent>100</wp:post_parent><wp:post_type>product_variation</wp:post_type><wp:status>publish</wp:status><wp:postmeta><wp:meta_key>_price</wp:meta_key><wp:meta_value>20</wp:meta_value></wp:postmeta></item>`;
    await importWxr(app, mk(v(101, "S") + v(102, "M")));
    await importWxr(app, mk(v(101, "S") + v(102, "M") + v(103, "L")));
    const sorts = (await app.db.query`SELECT sort FROM shop_variant ORDER BY id`).map((r) => Number(r.sort));
    assertEquals(sorts, [1, 2, 3]);
    const protect = (id: number) => v(id, "Private").replace("publish", "private");
    const product = await app.db.one`SELECT product_id FROM shop_variant LIMIT 1`;
    const partial = await importWxr(app, "<rss><channel><link>https://shop.test/</link>" + v(101, "S").replace("publish", "trash") + "</channel></rss>");
    assertEquals(partial.accessConflicts.map(c => c.pageId), [Number(product)]);
    assertEquals(Number((await cms(app).node(Number(product))).vs.access), 0);
    await (await cms(app).node(Number(product))).set("access", 1);
    const result = await importWxr(app, mk(protect(102) + protect(104)));
    assertEquals(result.accessConflicts.length, 2);
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM shop_variant`), 3);
    assertEquals(Number((await cms(app).node(Number(product))).vs.access), 0);
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("wp.import: preserves Gutenberg button justification, cover dim opacity, and gallery columns", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const dir = await fs.tempDir();
    try {
      await fs.write(`${dir}/a.png`, "\x89PNG\r\n\x1a\n");
      const wxr = `<rss><channel><title>Demo</title><link>http://old.test</link>
        <item><title>A</title><wp:post_id>10</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>http://old.test/wp-content/uploads/a.png</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[a.png]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Hero</title><wp:post_id>11</wp:post_id><wp:post_name>hero</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[<!-- wp:cover {"dimRatio":45} -->
<div class="wp-block-cover"><span class="wp-block-cover__background has-background-dim-45 has-background-dim"></span><div class="wp-block-cover__inner-container"><!-- wp:buttons {"layout":{"type":"flex","justifyContent":"center"}} -->
<div class="wp-block-buttons"><div class="wp-block-button"><a class="wp-block-button__link" href="#">Go</a></div></div>
<!-- /wp:buttons --></div></div>
<!-- /wp:cover -->
[gallery columns="2" ids="10"]]]></content:encoded>
        </item>
      </channel></rss>`;
      const { pageIds: [pageId] } = await importWxr(app, wxr, { lang: "en", uploadsDir: dir });
      const html = await (await app.fetch(new Request(`https://new.test/${await (await cms(app).node(pageId)).urlSeo("en")}`))).text();
      assertStringIncludes(html, 'class="wp-block-buttons is-content-justification-center"');
      assertStringIncludes(html, 'style="opacity:0.45"');
      assertStringIncludes(html, 'class="wp-block-gallery has-nested-images columns-2"');
      assertStringIncludes(html, ".is-content-justification-center{justify-content:center}");
      assertStringIncludes(html, ".wp-block-button.is-style-outline>.wp-block-button__link{");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  });
});

test("wp.import: featured image uses standard 'image' slot and empty posts page keeps clean root URL", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.blog", "wp.taxonomy", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de,en");
    const dir = await fs.tempDir();
    try {
      await fs.write(`${dir}/cover.png`, "\x89PNG\r\n\x1a\n");
      const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
        <item><title>Cover</title><wp:post_id>1</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
          <wp:attachment_url>http://old.test/wp-content/uploads/cover.png</wp:attachment_url>
          <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[cover.png]]></wp:meta_value></wp:postmeta>
        </item>
        <item><title>Start</title><wp:post_id>2</wp:post_id><wp:post_name>start</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[<p>Hello</p>]]></content:encoded>
        </item>
        <item><title>Aktuelles</title><link>http://old.test/aktuelles/</link><wp:post_id>3</wp:post_id><wp:post_name>aktuelles</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[]]></content:encoded>
        </item>
        <item><title>Herbst</title><link>http://old.test/herbst/</link><pubDate>Mon, 05 Oct 2026 10:00:00 +0000</pubDate><wp:post_id>4</wp:post_id><wp:post_name>herbst</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
          <content:encoded><![CDATA[<p>Text</p>]]></content:encoded>
          <wp:postmeta><wp:meta_key>_thumbnail_id</wp:meta_key><wp:meta_value><![CDATA[1]]></wp:meta_value></wp:postmeta>
        </item>
      </channel></rss>`;
      const { pageIds } = await importWxr(app, wxr, { lang: "de", uploadsDir: dir });
      const blogPage = await cms(app).node(pageIds[1]);
      const postPage = await cms(app).node(pageIds[2]);
      assertEquals(await blogPage.urlSeo("de"), "de/aktuelles");
      const img = await postPage.cms.image(postPage);
      assert(!!img, "expected featured image to be discoverable via cms.image()");
      const blogHtml = await (await app.fetch(new Request("https://new.test/de/aktuelles"))).text();
      assertStringIncludes(blogHtml, "wp-blog-post -has-cover");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  });
});

test("wp.import: replaceSite replaces matching starter service page with imported non-menu page", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de");
    const root = await cms(app).node(1);
    const service = await root.child("service", { access: 1, visible: false, searchable: false });
    const starterImprint = await service.child("imprint", { access: 1, visible: true, searchable: true });
    await starterImprint.title("de", "Impressum");

    const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
      <item><title>Home</title><link>http://old.test/</link><wp:post_id>1</wp:post_id><wp:post_name>home</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Home</p>]]></content:encoded>
      </item>
      <item><title>Impressum</title><link>http://old.test/impressum/</link><wp:post_id>2</wp:post_id><wp:post_name>impressum</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Firma AG</p>]]></content:encoded>
      </item>
      <item><title></title><wp:post_id>3</wp:post_id><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status><wp:menu_order>1</wp:menu_order>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value><![CDATA[post_type]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value><![CDATA[1]]></wp:meta_value></wp:postmeta>
      </item>
    </channel></rss>`;
    const { pageIds } = await importWxr(app, wxr, { lang: "de", replaceSite: true });
    const importedImprint = await cms(app).node(pageIds[1]);
    const refreshedStarter = await cms(app).node(starterImprint.id);
    assertEquals(Boolean(refreshedStarter.vs.visible), false);
    assertEquals(Boolean(importedImprint.vs.visible), true);
    assertEquals(Number(importedImprint.vs.basis), service.id);
    assertEquals(await importedImprint.urlSeo("de"), "de/impressum");
    await importWxr(app, wxr, { lang: "de", replaceSite: true });
    assertEquals(Boolean((await cms(app).node(importedImprint.id)).vs.visible), true);
  });
});

test("wp.seo: does not duplicate canonical link when cms.seo already emits one", async () => {
  await withWpApp(["wp.seo"], async (app) => {
    await app.modules.install(new URL("../../module/cms.seo/plugin.ts", import.meta.url).href, "cms.seo");
    await app.settings.core.url("https://new.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true, searchable: true });
    await page.title("en", "Canonical Test");
    const html = await (await app.fetch(new Request(`https://new.test/${await page.urlSeo("en")}`))).text();
    const matches = html.match(/rel=["']?canonical["']?/gi) ?? [];
    assertEquals(matches.length, 1);
  });
});

test("wp.password: blocks CMS node API and taxonomy leaks for locked pages while keeping 401 prompt", async () => {
  await withWpApp(["wp.password", "wp.taxonomy", "cms.cont.wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const secret = await root.createChild({ access: 1, visible: true, searchable: true });
    await secret.title("en", "Members Only");
    const flex = await secret.cont("main", "cms.cont.flexible");
    const text = await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.text");
    await text.text("main", "en", "<p>Door code 4829#</p>");
    // Visible public control page stays listed while password-protected page is hidden
    const pub = await root.createChild({ access: 1, visible: true, searchable: true });
    await pub.title("en", "Public News");
    const termId = await ensureTerm(app, "category", "Internal");
    await assignTerm(app, pub.id, termId);
    await assignTerm(app, secret.id, termId);
    await setPagePassword(app, secret.id, "turnen2026");

    // Page route shows 401 prompt (never leaks content)
    const pageRes = await app.fetch(new Request(`https://example.test/${await secret.urlSeo("en")}`));
    assertEquals(pageRes.status, 401);
    assert(!(await pageRes.text()).includes("4829#"));

    // Node API endpoints must never expose locked page or its content blocks anonymously
    for (const apiPath of [
      `api/cms/node/${secret.id}/html`,
      `api/cms/node/${secret.id}/contents`,
      `api/cms/node/${text.id}/html`,
      `api/cms/node/${text.id}/text/main`,
    ]) {
      const apiRes = await app.fetch(new Request(`https://example.test/${apiPath}`));
      assert(apiRes.status === 401 || apiRes.status === 403, `Expected 401/403 for ${apiPath}, got ${apiRes.status}`);
      assert(!(await apiRes.text()).includes("4829#"), `Secret leaked on ${apiPath}`);
    }

    // Taxonomy archive hides password-protected pages from guests
    const archive = await root.createChild({ access: 1, visible: true, searchable: true });
    await archive.title("en", "Archive");
    await (await archive.cont("main", "cms.cont.flexible")).createCont({
      module: "cms.cont.wp.taxonomy", settings: { mode: "archive", taxonomy: "category" },
    });
    const archHtml = await (await app.fetch(new Request(`https://example.test/${await archive.urlSeo("en")}`))).text();
    const archMain = archHtml.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ?? archHtml;
    assertStringIncludes(archMain, "Public News");
    assert(!archMain.includes("Members Only"));
  });
});

test("wp.import: password-protected pages are never public when wp.password is inactive and are reported", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const origGet = app.modules.get.bind(app.modules);
    app.modules.get = (name: string) => name === "wp.password" ? undefined : origGet(name);
    try {
      const wxr = `<rss><channel><title>Club</title><link>http://old.test</link>
      <item><title>Members Area</title><link>http://old.test/members/</link><wp:post_id>10</wp:post_id>
        <wp:post_name>members</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <wp:post_password>secret2026</wp:post_password>
        <content:encoded><![CDATA[<p>Confidential 9999</p>]]></content:encoded>
      </item>
      <item><title></title><wp:post_id>11</wp:post_id><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status><wp:menu_order>1</wp:menu_order>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value><![CDATA[post_type]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value><![CDATA[10]]></wp:meta_value></wp:postmeta>
      </item>
    </channel></rss>`;
      const res = await importWxr(app, wxr, { lang: "en" });
      assertEquals(res.lockedPages.length, 1);
      assertEquals(res.lockedPages[0].title, "Members Area");
      const node = await cms(app).node(res.pageIds[0]);
      assertEquals(Number(node.vs.access), 0);
      assertEquals(Boolean(node.vs.visible), false);
      const resp = await app.fetch(new Request(`https://new.test/${await node.urlSeo("en")}`));
      assert(resp.status !== 200);
      assert(!(await resp.text()).includes("Confidential 9999"));
    } finally {
      app.modules.get = origGet;
    }
  });
});

test("wp.import: discovers CPTs from ACF field-group locations, renders page-level ACF blocks, and reports skipped CPTs/menu items", async () => {
  await withWpApp(["wp.acf", "cms.cont.wp.acf", "wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    // Only a field group (no separate post_type_* definition), as in classic WP themes
    await importDefinitions(app, {
      key: "group_board", title: "Board Details", active: true,
      location: [[{ param: "post_type", operator: "==", value: "vorstand" }]],
      fields: [
        { key: "field_fn", name: "funktion", label: "Funktion", type: "text" },
        {
          key: "field_tasks", name: "aufgaben", label: "Aufgaben", type: "repeater", layout: "table",
          sub_fields: [{ key: "field_res", name: "ressort", label: "Ressort", type: "text" }],
        },
      ],
    });
    const wxr = `<rss><channel><title>TV</title><link>http://old.test</link>
      <wp:category><wp:term_id>8</wp:term_id><wp:category_nicename>events</wp:category_nicename><wp:cat_name>Events</wp:cat_name></wp:category>
      <item><title>Regula</title><link>http://old.test/vorstand/regula/</link><wp:post_id>1</wp:post_id>
        <wp:post_name>regula</wp:post_name><wp:post_type>vorstand</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Bio Regula</p>]]></content:encoded>
        <wp:postmeta><wp:meta_key>funktion</wp:meta_key><wp:meta_value><![CDATA[Präsidentin]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_funktion</wp:meta_key><wp:meta_value><![CDATA[field_fn]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>aufgaben</wp:meta_key><wp:meta_value><![CDATA[1]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_aufgaben</wp:meta_key><wp:meta_value><![CDATA[field_tasks]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>aufgaben_0_ressort</wp:meta_key><wp:meta_value><![CDATA[Vereinsführung]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_aufgaben_0_ressort</wp:meta_key><wp:meta_value><![CDATA[field_res]]></wp:meta_value></wp:postmeta>
      </item>
      <item><title>Local Bakery</title><wp:post_id>2</wp:post_id><wp:post_type>sponsor</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[<p>Sponsor</p>]]></content:encoded>
      </item>
      <item><title>External Link</title><wp:post_id>3</wp:post_id><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status><wp:menu_order>1</wp:menu_order>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value><![CDATA[custom]]></wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_url</wp:meta_key><wp:meta_value><![CDATA[https://stv-fsg.ch]]></wp:meta_value></wp:postmeta>
      </item>
      <item><wp:post_type>nav_menu_item</wp:post_type><wp:status>publish</wp:status>
        <wp:postmeta><wp:meta_key>_menu_item_type</wp:meta_key><wp:meta_value>taxonomy</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object</wp:meta_key><wp:meta_value>category</wp:meta_value></wp:postmeta>
        <wp:postmeta><wp:meta_key>_menu_item_object_id</wp:meta_key><wp:meta_value>8</wp:meta_value></wp:postmeta>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "en" });
    assertEquals(res.imported, 1);
    assertEquals(res.skippedPostTypes, [{ type: "sponsor", count: 1 }]);
    assertEquals(res.skippedMenuItems, [{ title: "External Link", type: "custom" }, { title: "Events", type: "taxonomy" }]);
    const page = await cms(app).node(res.pageIds[0]);
    const html = await (await app.fetch(new Request(`https://new.test/${await page.urlSeo("en")}`))).text();
    assertStringIncludes(html, "Bio Regula");
    assertStringIncludes(html, "Präsidentin");
    assertStringIncludes(html, "Vereinsführung");
    await importWxr(app, wxr.replace("<wp:status>publish", "<wp:status>private"), { lang: "en" });
    const denied = await app.fetch(new Request("https://new.test/api/cms/node/" + page.id + "/html"));
    assertEquals(denied.status, 403);
    assert(!(await denied.text()).includes("Präsidentin"));
  });
});

test("wp.import: classic HTML repair, resized/umlaut/http-https media rewrites, distorted image dimensions, and unrewritten media report", async () => {
  // Pure classicHtml check: wpautop, unclosed inline tags, stray </p>, <font>/<center>
  const repaired = classicHtml(`First paragraph\n\n<b>Heading:\n<div>Line</p>\n<font color="red">Note</font> <center>Centered</center>\n\n<i>Tail`);
  assertStringIncludes(repaired, "<p>First paragraph</p>");
  assertStringIncludes(repaired, "<p><b>Heading:</b></p><div>Line");
  assert(!repaired.includes("Line</p>") && !repaired.includes("<font") && !repaired.includes("<center"));
  assertStringIncludes(repaired, "<i>Tail</i>");

  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://new.test/");
    // Create a minimal valid 40x20 PNG file in temp uploads dir with an umlaut in its filename
    const tmpDir = await fs.tempDir();
    const subDir = `${tmpDir}/2009/06`;
    await fs.mkdir(subDir);
    // Minimal valid 40x20 PNG (IHDR width=40, height=20)
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x28, 0x00, 0x00, 0x00, 0x14, 0x08, 0x02, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
    ]);
    await fs.write(`${subDir}/Turnfest_Übung_2009.png`, png);
    const wxr = `<rss><channel><title>TV</title><link>http://old.test</link>
      <item><title>Turnfest</title><wp:post_id>5</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
        <wp:attachment_url>http://old.test/wp-content/uploads/2009/06/Turnfest_Übung_2009.png</wp:attachment_url>
        <wp:postmeta><wp:meta_key>_wp_attached_file</wp:meta_key><wp:meta_value><![CDATA[2009/06/Turnfest_Übung_2009.png]]></wp:meta_value></wp:postmeta>
      </item>
      <item><title>Turnfest 2009</title><link>http://old.test/turnfest-2009/</link><wp:post_id>6</wp:post_id>
        <wp:post_name>turnfest-2009</wp:post_name><wp:post_type>post</wp:post_type><wp:status>publish</wp:status>
        <content:encoded><![CDATA[Intro 2009

<img src="http://old.test/wp-content/uploads/2009/06/Turnfest_Übung_2009-300x200.png" width="900" height="50" alt="Raw">
<img src="https://old.test/wp-content/uploads/2009/06/Turnfest_%C3%9Cbung_2009-300x200.png" width="20" height="10" alt="Encoded">
<a href="https://old.test/verein/">Verein</a>
<img src="http://old.test/wp-content/uploads/2009/06/missing.jpg" alt="Missing">]]></content:encoded>
      </item>
    </channel></rss>`;
    try {
      const res = await importWxr(app, wxr, { lang: "en", uploadsDir: tmpDir });
      assertEquals(res.media, 1);
      assertEquals(res.unrewrittenMedia.length, 1);
      assertEquals(res.unrewrittenMedia[0].urls, ["http://old.test/wp-content/uploads/2009/06/missing.jpg"]);
      const page = await cms(app).node(res.pageIds[0]);
      const html = await (await app.fetch(new Request(`https://new.test/${await page.urlSeo("en")}`))).text();
      assertStringIncludes(html, "<p>Intro 2009</p>");
      assert(!html.includes("Turnfest_Übung_2009-300x200"));
      assert(!html.includes("Turnfest_%C3%9Cbung_2009-300x200"));
      assertStringIncludes(html, 'width="40" height="20"'); // distorted 900x50 fixed to natural 40x20
      assertStringIncludes(html, 'width="20" height="10"'); // proportional 20x10 preserved
      assertStringIncludes(html, 'href="/verein/"'); // https://old.test rewritten despite http:// channel base
    } finally {
      await fs.remove(tmpDir, { recursive: true });
    }
  });
});

test("wp.import & wp.seo: preserves WordPress robots directives (noindex, follow / noindex, nofollow / index, nofollow)", async () => {
  await withWpApp(["wp.import", "wp.seo"], async (app) => {
    await app.settings.core.url("https://new.test/");
    const meta = (pairs: Record<string, string>) => Object.entries(pairs)
      .map(([k, v]) => `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`).join("");
    const item = (id: number, title: string, slug: string, extra: string) => `<item><title>${title}</title><wp:post_id>${id}</wp:post_id>
      <wp:post_name>${slug}</wp:post_name><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
      <content:encoded><![CDATA[<p>${title}</p>]]></content:encoded>${extra}</item>`;
    const wxr = `<rss><channel>
      ${item(1, "Imprint", "imprint", meta({ "_yoast_wpseo_meta-robots-noindex": "1" }))}
      ${item(2, "Private", "private-info", meta({ "_yoast_wpseo_meta-robots-noindex": "1", "_yoast_wpseo_meta-robots-nofollow": "1" }))}
      ${item(3, "RankMath", "rank-math", meta({ rank_math_robots: 'a:1:{i:0;s:7:"noindex";}' }))}
      ${item(4, "NoFollowOnly", "nofollow-only", meta({ "_yoast_wpseo_meta-robots-nofollow": "1" }))}
    </channel></rss>`;
    const { pageIds: [imprintId, privateId, rmId, nfId] } = await importWxr(app, wxr, { lang: "en" });
    const fetchPage = async (id: number) =>
      (await app.fetch(new Request(`https://new.test/${await (await cms(app).node(id)).urlSeo("en")}`))).text();

    assertStringIncludes(await fetchPage(imprintId), '<meta name="robots" content="noindex, follow">');
    assertStringIncludes(await fetchPage(privateId), '<meta name="robots" content="noindex, nofollow">');
    assertStringIncludes(await fetchPage(rmId), '<meta name="robots" content="noindex, follow">');
    assertStringIncludes(await fetchPage(nfId), '<meta name="robots" content="index, nofollow">');

    // Turning searchable back on clears the stale noindex directive.
    const imprint = await cms(app).node(imprintId);
    await imprint.set("searchable", true);
    assert(!(await fetchPage(imprintId)).includes('name="robots"'));
  });
});

test("cms.cont.wp.blog: renders search, filter, and reading-time labels in the page language (de, fr, it, en)", async () => {
  await withWpApp(["cms.cont.wp.blog", "wp.taxonomy", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://new.test/");
    await app.settings.core.langs("de,fr,it,en");
    const root = await cms(app).node(1);
    const blog = await root.createChild({ access: 1, visible: true, searchable: true });
    await blog.title("de", "Aktuelles");
    await blog.title("fr", "Actualités");
    await blog.title("it", "Notizie");
    await blog.title("en", "News");
    const flex = await blog.cont("main", "cms.cont.flexible");
    await (await flex.createCont({ module: "cms.cont.section" })).cont("main", "cms.cont.wp.blog");
    const post = await blog.createChild({ access: 1, visible: true, searchable: true, online_start: 1700000000 });
    await post.title("de", "Herbstkarte");
    await post.title("fr", "Carte d'automne");
    await post.title("it", "Menu autunnale");
    await post.title("en", "Autumn Menu");
    await assignTerm(app, post.id, await ensureTerm(app, "category", "News"));
    await blog.urlsGen();
    await post.urlsGen();

    const deHtml = await (await app.fetch(new Request(`https://new.test/${await blog.urlSeo("de")}?wp_q=herbst`))).text();
    assertStringIncludes(deHtml, 'placeholder="Beiträge durchsuchen…"');
    assertStringIncludes(deHtml, "Alle Kategorien");
    assertStringIncludes(deHtml, "Min. Lesezeit");
    assertStringIncludes(deHtml, 'Suche: &quot;herbst&quot;');

    const frHtml = await (await app.fetch(new Request(`https://new.test/${await blog.urlSeo("fr")}?wp_q=automne`))).text();
    assertStringIncludes(frHtml, 'placeholder="Rechercher des articles…"');
    assertStringIncludes(frHtml, "Toutes les catégories");
    assertStringIncludes(frHtml, "min de lecture");
    assertStringIncludes(frHtml, 'Recherche: &quot;automne&quot;');
    assert(!frHtml.includes("Beiträge durchsuchen") && !frHtml.includes("Min. Lesezeit"));

    const itHtml = await (await app.fetch(new Request(`https://new.test/${await blog.urlSeo("it")}`))).text();
    assertStringIncludes(itHtml, 'placeholder="Cerca articoli…"');
    assertStringIncludes(itHtml, "Tutte le categorie");
    assertStringIncludes(itHtml, "min di lettura");

    const enHtml = await (await app.fetch(new Request(`https://new.test/${await blog.urlSeo("en")}`))).text();
    assertStringIncludes(enHtml, 'placeholder="Search posts…"');
    assertStringIncludes(enHtml, "All categories");
    assertStringIncludes(enHtml, "min read");
  });
});

test("wp.import: reports shared classic gallery attachments lacking translations on multilingual pages", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,fr,en");
    const wxr = `<rss><channel><title>Site</title><link>http://old.test</link>
      <item><title>Dish</title><wp:post_id>48</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
        <wp:attachment_url>http://old.test/wp-content/uploads/dish.png</wp:attachment_url>
        <excerpt:encoded><![CDATA[Felchen-Tatar]]></excerpt:encoded>
        <wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value><![CDATA[Frisches Tatar]]></wp:meta_value></wp:postmeta>
      </item>
      <item><title>Plain</title><wp:post_id>49</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
        <wp:attachment_url>http://old.test/wp-content/uploads/plain.png</wp:attachment_url>
      </item>
      <item><title>FrenchOnly</title><wp:post_id>50</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
        <wp:attachment_url>http://old.test/wp-content/uploads/fr.png</wp:attachment_url>
        <excerpt:encoded><![CDATA[Tartare de féra]]></excerpt:encoded>
        <category domain="language" nicename="fr"><![CDATA[Français]]></category>
      </item>
      <item><title>Galerie DE</title><wp:post_id>64</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <category domain="language" nicename="de"><![CDATA[Deutsch]]></category>
        <category domain="post_translations" nicename="pll_gal"><![CDATA[pll_gal]]></category>
        <content:encoded><![CDATA[[gallery ids="48,49"]]]></content:encoded>
      </item>
      <item><title>Galerie FR</title><wp:post_id>65</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <category domain="language" nicename="fr"><![CDATA[Français]]></category>
        <category domain="post_translations" nicename="pll_gal"><![CDATA[pll_gal]]></category>
        <content:encoded><![CDATA[[gallery ids="48,49,50"]]]></content:encoded>
      </item>
      <item><title>Gallery EN</title><wp:post_id>66</wp:post_id><wp:post_type>page</wp:post_type><wp:status>publish</wp:status>
        <category domain="language" nicename="en"><![CDATA[English]]></category>
        <category domain="post_translations" nicename="pll_gal"><![CDATA[pll_gal]]></category>
        <content:encoded><![CDATA[[gallery ids="48,50"]]]></content:encoded>
      </item>
    </channel></rss>`;
    const res = await importWxr(app, wxr, { lang: "de" });
    const [galId] = res.pageIds;
    // DE uses 48 first (no warning); 49 has no alt/caption (no warning); 50 is natively FR (warned on EN, not FR).
    assertEquals(res.untranslatedMedia, [
      { pageId: galId, title: "Galerie FR", lang: "fr", attachments: [48] },
      { pageId: galId, title: "Gallery EN", lang: "en", attachments: [48, 50] },
    ]);
  });
});

test("review 2: lock protected products on creation and resume, including review access", async () => {
  await withWpApp(["wp.import", "wp.shop_extras"], async (app) => {
    await app.settings.core.url("https://shop.test/");
    const product = (id: number, pw = "") => `<item><title>Test${id}</title>
      <wp:post_id>${id}</wp:post_id><wp:post_type>product</wp:post_type><wp:status>publish</wp:status>
      <wp:post_password>${pw}</wp:post_password><content:encoded>Details${id}</content:encoded>
      <wp:comment><wp:comment_type>review</wp:comment_type><wp:comment_content>Stars${id}</wp:comment_content><wp:comment_approved>1</wp:comment_approved></wp:comment></item>`;
    const load = (pw: string) => importWxr(app, "<rss><channel>" + product(1, "pw") + product(2, pw) + product(3) + "</channel></rss>");
    const first = await load("");
    const ids = (await app.db.col`SELECT target_id FROM wp_import_map WHERE kind = ${"product"} ORDER BY orig_id`).map(Number);
    const rights = async () => Promise.all(ids.map(async (id) => Number((await cms(app).node(id)).vs.access)));
    assertEquals(await rights(), [0, 1, 1]);
    assertEquals(first.accessConflicts.length, 1);
    await load("pw");
    await load("");
    assertEquals(await rights(), [0, 0, 1]);
    for (const id of ids) {
      const details = await app.fetch(new Request("https://shop.test/api/cms/node/" + id + "/html"));
      assertEquals(details.status, id === ids[2] ? 200 : 403);
      const reviews = await app.fetch(new Request("https://shop.test/api/wp.shop_extras/reviews/" + id));
      assertEquals(reviews.status, id === ids[2] ? 200 : 403);
      assertEquals((await reviews.text()).includes("Stars"), id === ids[2]);
    }
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("review 2: private product reviews require product access", async () => {
  await withWpApp(["wp.shop_extras"], async (app) => {
    await app.settings.core.url("https://shop.test/");
    const root = await cms(app).node(1);
    const product = await (await root.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.shop.product", access: 0 });
    const res = await app.fetch(new Request("https://shop.test/api/wp.shop_extras/reviews/" + product.id));
    assertEquals(res.status, 403);
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("review 1: menu hides the label of an unreadable page", async () => {
  await withWpApp(["cms.cont.wp.menu"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 0 });
    const menu = await root.createCont({ module: "cms.cont.wp.menu" });
    await menu.settings.items(JSON.stringify([{ pageId: page.id, label: "PrivateLabel" }, { label: "Group" }]));
    const reader = Number(await app.db.table("usr").insert({ username: "reader", active: true }));
    const result = await runAs(app, reader, "test", async () => String(await menuBlock.node.render(menu, { ctx: getCtx() })));
    assertStringIncludes(result, "Group");
    assert(!result.includes("PrivateLabel"));
  });
});

test("wp.import: guest access per source ID survives two complete imports and a partial export", async (t) => {
  const root = fileURLToPath(new URL("../../../tmp/runden/", import.meta.url));
  const sites = existsSync(root) ? readdirSync(root).filter(n => n.startsWith("wp-") && existsSync(root + n + "/export.xml")) : [];
  if (!sites.length) return t.skip("Local WXR exports unavailable");
  const wp = ["wp.import", "wp.acf", "wp.password", "wp.comments", "wp.media", "wp.shop_extras", "cms.cont.wp.acf", "cms.cont.wp.reusable", "cms.layout.wp.1"];
  const failures: string[] = [];
  for (const site of sites) await withWpApp(wp, async app => {
    const dir = root + site;
    const xml = readFileSync(dir + "/export.xml", "utf8");
    const types = new Set(Array.from(xml.matchAll(/<wp:post_type>(.*?)<\/wp:post_type>/g), m => m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "")));
    const items = parseWxr(xml, types);
    assertEquals(items.length, xml.match(/<item>/g)?.length);
    const source = new Map(items.map(i => [i.origId, i]));
    const base = "https://example.test/";
    await app.settings.core.url(base);
    await app.settings.core.langs([...new Set(["de", "en", ...items.map(i => i.lang).filter(Boolean)])].join(","));
    if (existsSync(dir + "/acf-export.json")) await importDefinitions(app, readFileSync(dir + "/acf-export.json", "utf8"));
    // The association export deliberately omits the sponsor definition to exercise the separate skipped-type test.
    if (types.has("sponsor")) await importDefinitions(app, { key: "post_type_sponsor", title: "Sponsor", post_type: "sponsor", active: true });
    // Supply the shop destinations that the installed storefront would provide.
    if (types.has("product")) for (const mod of ["cms.cont.shop.cart", "cms.cont.shop.address"]) {
      const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true });
      await page.title("de", mod);
      await (await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.section" })).cont("main", mod);
    }
    const partial = xml.replace(/<item>[\s\S]*?<\/item>/g, block => /<wp:post_type>(?:<!\[CDATA\[)?(?:attachment|wp_block|wpcf7_contact_form|product_variation)\b/.test(block) ? block : "");
    assert(partial !== xml && partial.includes("<item>"));
    for (const [round, data] of [xml, xml, partial].entries()) {
      const result = await importWxr(app, data, { lang: "de", uploadsDir: dir + "/wordpress/wp-content/uploads", replaceSite: round < 2, layout: "cms.layout.wp.1" });
      const targets = new Map<number, number[]>();
      const pages = new Set<number>();
      for (const r of await app.db.query`SELECT kind, orig_id, target_id FROM wp_import_map`) {
        if (r.kind === "page") pages.add(Number(r.target_id));
        if (r.kind !== "variation") targets.getOrInsertComputed(Number(r.orig_id), () => []).push(Number(r.target_id));
      }
      for (const row of await app.db.query`SELECT m.orig_id, v.product_id FROM wp_import_map m JOIN shop_variant v ON m.target_id = v.id WHERE m.kind = ${"variation"}`) {
        targets.set(Number(row.orig_id), [Number(row.product_id)]);
      }
      const redirects = new Map((await app.db.query`SELECT request, redirect FROM page_redirect`).map(r => [String(r.request), Number(r.redirect)]));
      for (const it of items) {
        if (it.type === "page" && it.link && !targets.has(it.origId)) {
          const page = redirects.get(new URL(it.link).pathname.slice(1));
          if (page) targets.set(it.origId, [page]);
        }
      }
      for (const it of items) {
        const parent = source.get(it.origParent);
        const menu = it.type === "nav_menu_item";
        const id = menu ? Number(it.meta._menu_item_object_id) : it.origId;
        const ids = targets.get(id) ?? [];
        const label = site + "/" + (round + 1) + " " + it.type + "#" + it.origId;
        // Internal settings and unsupported menu links have no independent public node.
        if (menu && it.meta._menu_item_type !== "post_type") {
          if (round < 2) assert(result.skippedMenuItems.some(m => m.type === it.meta._menu_item_type), label);
          continue;
        }
        if (it.type === "elementor_library") {
          assertEquals(ids, [], label);
          continue;
        }
        const origin = menu ? source.get(id) : it.status === "inherit" && parent ? parent : it;
        assert(origin, label);
        const open = !it.password && !origin.password && ["publish", "inherit"].includes(origin.status);
        if (!ids.length) failures.push(label + " no target");
        for (const target of ids) {
          const url = it.type === "attachment" ? await (await app.dbFiles.file(target)).url() : "/api/cms/node/" + target + "/html";
          const urls = [url];
          if (!menu && it.type !== "attachment" && pages.has(target)) urls.push(await (await cms(app).node(target)).urlSeo(it.lang || "de"));
          for (const path of urls) {
            let res = await app.fetch(new Request(new URL(path, base)));
            if (res.status === 301) res = await app.fetch(new Request(new URL(res.headers.get("location")!, base)));
            await res.body?.cancel();
            if (open ? res.status !== 200 : ![401, 403].includes(res.status)) failures.push(label + " " + path + " HTTP " + res.status);
          }
        }
      }
    }
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product", "cms.cont.shop.cart", "cms.cont.shop.address"], ["cms.cont.form", "cms.cont.form.fields"]);
  assertEquals(failures, []);
});

test("wp.import: warn about a deactivated variation before changing any page, even on a partial import", async () => {
  await withWpApp(["wp.import", "cms.backend.cms.wp_import"], async app => {
    await app.settings.core.url("https://new.test/");
    const admin = Number(await app.db.table("usr").insert({ username: "owner", active: true, superuser: true }));
    const backend = await (await cms(app).node(1)).createCont({ module: "cms.backend.cms.wp_import" });
    const item = (id: number, type: string, title: string, status: string) =>
      `<item><title>${title}</title><wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>${status}</wp:status>
      <wp:post_parent>${type === "product_variation" ? 10 : 0}</wp:post_parent><content:encoded>Text</content:encoded></item>`;
    const variation = (status: string) => item(11, "product_variation", "Blue &amp; S", status);
    const first = await importWxr(app, item(10, "product", "Tee", "publish") + variation("publish") +
      item(12, "product_variation", "Green", "private") + item(13, "page", "Other", "publish"), { confirmProductLocks: "" });
    assertEquals(first.products, 1);
    const product = Number(await app.db.one`SELECT product_id FROM shop_variant LIMIT 1`);
    const xml = item(13, "page", "Other", "private") + variation("private");
    const state = async () => (await app.db.col`SELECT access FROM page WHERE id IN (${product}, ${first.pageIds[0]})`).map(Number);
    await runAs(app, admin, "test", async () => {
      const vars = { run_import: "1", xml, acf_user_4: "owner" };
      const preview = String(await backend.html(vars));
      assertStringIncludes(preview, "Blue &amp; S");
      assertStringIncludes(preview, "entire product “Tee”");
      assertStringIncludes(preview, "older file");
      assertStringIncludes(preview, 'name="acf_user_4"');
      assertStringIncludes(preview, `name=confirm_product_locks value="${product}"`);
      assertEquals(await state(), [1, 1]);
      const api = await app.api["wp.import"].wxr.post({ xml }) as Awaited<ReturnType<typeof importWxr>>;
      assertEquals(api.confirmProductLocks, String(product));
      assertEquals(await state(), [1, 1]);
      await backend.html({ ...vars, confirm_product_locks: String(product) });
      assertEquals(await state(), [0, 0]);
    });
  }, ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("wp.import: page overrides, open comments without replies and actionable notices", async () => {
  await withWpApp(["wp.import", "cms.layout.wp.1", "cms.cont.wp.comments"], async app => {
    const item = (id: number, title: string, code: string, comments: string) => `<item><wp:post_id>${id}</wp:post_id>
      <wp:post_type>post</wp:post_type><wp:status>publish</wp:status><title>${title}</title>
      <wp:postmeta><wp:meta_key>site-content-layout</wp:meta_key><wp:meta_value>full-width-container</wp:meta_value></wp:postmeta>
      <wp:postmeta><wp:meta_key>site-sidebar-layout</wp:meta_key><wp:meta_value>left-sidebar</wp:meta_value></wp:postmeta>
      <wp:comment_status>${comments}</wp:comment_status><content:encoded>[${code} lang="en"]</content:encoded></item>`;
    const xml = item(1, "Visit", "store_hours", "open") + item(2, "Pricing", "fee_calculator", "closed") +
      item(3, "More", "unknown_box", "closed") + item(4, "Manual", "plain", "closed").replace(">post<", ">document<");
    const opts = { layout: "cms.layout.wp.1", replaceSite: true, siteUrl: "http://127.0.0.1/" };
    const { pageIds, warnings } = await importWxr(app, xml, opts);
    assertEquals(pageIds.length, 3);
    assert(warnings.some(w => w.includes("home page could not")));
    assert(warnings.some(w => w.includes("Visit") && w.includes("hours as text")));
    assert(warnings.some(w => w.includes("Pricing") && w.includes("quote request")));
    assert(warnings.some(w => w.includes("More") && w.includes("[unknown_box]")));
    assert(warnings.some(w => w.includes("Manual") && w.includes("document")));
    await importWxr(app, xml, opts);
    for (const id of pageIds) {
      const page = await cms(app).node(id);
      assertEquals([page.settings.container(), page.settings.sidebar()], ["full", "left"]);
      const blocks = await (await page.cont("main")).conts();
      assertEquals(blocks.filter(c => c.vs.module === "cms.cont.wp.comments").length, id === pageIds[0] ? 1 : 0);
    }
  });
});

test("wp.import: keep former slugs in their permalink directory without taking over current addresses", async () => {
  await withWpApp(["wp.import"], async app => {
    const post = (id: number, slug: string, old: string[]) => `<item><title>${slug}</title>
      <link>https://old.test/sub/2018/${slug}/</link>
      <wp:post_id>${id}</wp:post_id><wp:post_name>${slug}</wp:post_name><wp:status>publish</wp:status>
      ${old.map(value => `<wp:postmeta><wp:meta_key>_wp_old_slug</wp:meta_key><wp:meta_value>${value}</wp:meta_value></wp:postmeta>`).join("")}</item>`;
    const xml = `<rss><channel><link>https://old.test/sub/</link>
      ${post(1, "now", ["before", "fr%C3%BCher", "other", "taken", "../bad"])}${post(2, "other", [])}</channel></rss>`;
    await app.db.table("page_redirect").insert({ request: "2018/taken/", redirect: "1" });
    const { pageIds: [now, other] } = await importWxr(app, xml);
    await importWxr(app, xml);
    const rows = await app.db.query`SELECT request, redirect FROM page_redirect WHERE request LIKE ${"2018/%"} ORDER BY request`;
    assertEquals(rows.map(r => [r.request, Number(r.redirect)]), [
      ["2018/before/", now], ["2018/früher/", now], ["2018/now/", now], ["2018/other/", other], ["2018/taken/", 1],
    ]);
  });
});

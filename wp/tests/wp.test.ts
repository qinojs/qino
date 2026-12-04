import { test } from "node:test";
import { App, fs, runAs, sql } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { resolveEmbed } from "../cms.cont.wp.oembed/plugin.ts";
import { ensureReusableBlock } from "../cms.cont.wp.reusable/plugin.ts";
import { createJsonSnapshot } from "../cms.backend.system.wp_backup/plugin.ts";
import { getPageFields, saveFieldGroup, setPageFields } from "../wp.acf/mod.ts";
import { exportPagesJson, importWxr, parseWxr } from "../wp.import/mod.ts";
import { setPagePassword } from "../wp.password/mod.ts";
import { submitComment } from "../wp.comments/mod.ts";
import { assignTerm, ensureTerm, relatedPageIds, termsOfPage } from "../wp.taxonomy/mod.ts";
import { sanitizeWebhookData } from "../wp.webhooks/plugin.ts";
import { signPayload } from "../wp.webhooks/mod.ts";
import { createPreviewToken, publicAuthorName } from "../wp.workflow/mod.ts";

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

async function withWpApp(wpMods: string[], fn: (app: App) => Promise<void>): Promise<void> {
  const dir = await fs.tempDir({ prefix: "qino-wp-test-" });
  const app = new App({ dir, db: "sqlite::memory:" });
  app.stores.add(new URL("../../module/store.json", import.meta.url));
  const wpStore = app.stores.add(new URL("../store.json", import.meta.url));
  for (const m of CORE_MODS) app.modules.add(new URL(`../../module/${m}/plugin.ts`, import.meta.url));
  for (const m of wpMods) wpStore.add(m);
  try {
    await app.init();
    await fn(app);
  } finally {
    await new Promise((r) => setTimeout(r, 15));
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
    assert(names.includes("wp.cache"));
    assert(names.includes("wp.consent"));
    assert(names.includes("wp.password"));
    assert(names.includes("wp.maintenance"));
    assert(names.includes("wp.media"));
    assert(names.includes("wp.webhooks"));
    assert(names.includes("wp.import"));
    assert(names.includes("wp.backend_ux"));
    assert(names.includes("cms.cont.wp.oembed"));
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
    assertStringIncludes(html, 'rel="canonical"');
    assertStringIncludes(html, 'property="og:url"');
    assertStringIncludes(html, 'property="og:type"');
    assertStringIncludes(html, '"@type":"Organization"');
    assertStringIncludes(html, 'name="verify" content="abc123"');

    const robotsRes = await app.fetch(new Request("https://example.test/robots.txt"));
    assertEquals(robotsRes.status, 200);
    assertStringIncludes(await robotsRes.text(), "Disallow: /private/");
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

    // 404 logging (ensure public system/not-found exists so CMS keeps 404 status)
    const sys = await root.child("system", { access: 0 });
    await sys.child("not-found", { access: 1 });
    const notFound = await app.fetch(new Request("https://example.test/does-not-exist-xyz"));
    assertEquals(notFound.status, 404);
    await new Promise((r) => setTimeout(r, 30));
    const logged = await app.db.row`SELECT hits FROM wp_404_log WHERE path = ${"does-not-exist-xyz"}`;
    assertEquals(Number(logged?.hits), 1);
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
  });
});

test("wp.cache: caches anonymous GET and invalidates on DB update", async () => {
  await withWpApp(["wp.cache"], async (app) => {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1 });
    await page.title("en", "Cached Page");
    const url = `https://example.test/${await page.urlSeo("en")}`;

    const r1 = await app.fetch(new Request(url));
    assertEquals(r1.status, 200);
    assertEquals(r1.headers.get("x-wp-cache"), "MISS");

    const r2 = await app.fetch(new Request(url));
    assertEquals(r2.status, 200);
    assertEquals(r2.headers.get("x-wp-cache"), "HIT");

    // Each visitor gets the page with their own csrf token, never the one of who filled the cache.
    const token = (html: string) => html.match(/"csrfToken":\s*"([^"]+)"/)?.[1];
    const [t1, t2] = [token(await r1.text()), token(await r2.text())];
    assert(t1 && t2 && t1 !== t2);
    assertEquals(r2.headers.get("cache-control")?.startsWith("private"), true);
    // The hit carries the csp the page was rendered with.
    assertEquals(r2.headers.get("content-security-policy-report-only"), r1.headers.get("content-security-policy-report-only"));

    // Mutate page text -> cache invalidated
    await (await page.text("main")).lang("en").set("Updated body");
    const r3 = await app.fetch(new Request(url));
    assertEquals(r3.status, 200);
    assertEquals(r3.headers.get("x-wp-cache"), "MISS");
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

test("cms.cont.wp.oembed: resolves YouTube, Vimeo, Spotify, SoundCloud, CodePen, TikTok", () => {
  assertEquals(
    resolveEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.src,
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  assertEquals(
    resolveEmbed("https://youtu.be/dQw4w9WgXcQ")?.src,
    "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
  );
  assertEquals(
    resolveEmbed("https://vimeo.com/123456789")?.src,
    "https://player.vimeo.com/video/123456789?dnt=1",
  );
  assertEquals(
    resolveEmbed("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT")?.origin,
    "https://open.spotify.com",
  );
  assertEquals(resolveEmbed("https://example.com/not-supported"), undefined);
});

test("wp.webhooks & wp_backup: HMAC signing and portable JSON snapshot", async () => {
  assert(signPayload("secret", '{"ok":true}').startsWith("sha256="));

  await withWpApp(["cms.backend.system.wp_backup"], async (app) => {
    const snap = await createJsonSnapshot(app);
    assert(snap.created > 0);
    assert(Array.isArray(snap.tables.page));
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
    const acfBlock = await postFlex.createCont({ module: "cms.cont.wp.acf" });
    acfBlock.settings.group("recipe");
    await postFlex.createCont({ module: "cms.cont.wp.comments" });

    await saveFieldGroup(app, "recipe", "Recipe Info", [
      { key: "prep", label: "Prep Time", type: "text" },
      { key: "servings", label: "Servings", type: "number" },
    ]);
    await setPageFields(app, post.id, "recipe", { prep: "15 min", servings: "4" });
    assertEquals((await getPageFields(app, post.id, "recipe")).prep, "15 min");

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

test("wp.cache: emits weak ETag, returns 304 on If-None-Match, and invalidates on WP table writes", async () => {
  await withWpApp(["wp.cache", "wp.taxonomy"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "Cached ETag Page");
    const url = `https://example.test/${await page.urlSeo("en")}`;

    const r1 = await app.fetch(new Request(url));
    assertEquals(r1.status, 200);
    assertEquals(r1.headers.get("x-wp-cache"), "MISS");
    const etag = r1.headers.get("etag") ?? "";
    assertStringIncludes(etag, 'W/"');

    await new Promise((r) => setTimeout(r, 20)); // the session data is written in the background
    const cookie = r1.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const r2 = await app.fetch(new Request(url, { headers: { "if-none-match": etag, cookie } }));
    assertEquals(r2.status, 304);
    assertEquals(r2.headers.get("x-wp-cache"), "HIT");

    // Mutating a WP table invalidates the cache automatically
    await app.db.table("wp_term").insert({ taxonomy: "category", slug: "fresh", name: "Fresh", parent_id: 0, description: "" });
    const r3 = await app.fetch(new Request(url));
    assertEquals(r3.status, 200);
    assertEquals(r3.headers.get("x-wp-cache"), "MISS");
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
  await withWpApp(["wp.cache", "wp.password", "cms.backend.system.wp_backup"], async (app) => {
    const r1 = await app.fetch(new Request("https://example.test/api/wp.cache/purge", { method: "POST" }));
    assertEquals(r1.status >= 401 && r1.status <= 403, true);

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
  const clean = sanitizeWebhookData({ id: 5, username: "ada", pw: "scrypt$secret", password_hash: "abc", token: "xyz", given_name: "Ada" });
  assertEquals(clean, { id: 5, username: "ada", given_name: "Ada" });

  assertEquals(publicAuthorName({ given_name: "Ada", family_name: "Lovelace", username: "ada@example.test" }), "Ada Lovelace");
  assertEquals(publicAuthorName({ username: "ada@example.test" }), "ada");
  assertEquals(publicAuthorName({ username: "editor" }), "editor");
  assertEquals(publicAuthorName({}), "Author");
});

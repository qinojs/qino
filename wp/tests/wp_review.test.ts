import { test } from "node:test";
import { App, fs, getCtx, runAs } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { getPageFields, importDefinitions, setPageFields } from "../wp.acf/mod.ts";
import { cleanGutenbergHtml, processShortcodes, scanHtml, stripShortcodes } from "../wp.import/html.ts";
import { builderShortcodes, captions, cf7Fields, classicHtml, importWxr } from "../wp.import/mod.ts";
import { setPagePassword } from "../wp.password/mod.ts";
import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";
import { createPreviewToken } from "../wp.workflow/mod.ts";

const CORE_MODS = [
  "cms",
  "cms.backend",
  "cms.cont.flexible",
  "cms.cont.search",
  "cms.cont.text",
  "cms.image",
  "cms.layout.standard.2",
  "cms.seo",
  "auth",
  "identity",
  "seo",
  "u2",
];

async function withWpApp(
  wpMods: string[],
  fn: (app: App) => Promise<void>,
  extraCore: string[] = [],
  shopMods: string[] = [],
): Promise<void> {
  const dir = await fs.tempDir({ prefix: "qino-wp-review-" });
  const app = new App({ dir, db: "sqlite::memory:" });
  app.stores.add(new URL("../../module/store.json", import.meta.url));
  if (shopMods.length) app.stores.add(new URL("../../fin/store.json", import.meta.url));
  const shopStore = shopMods.length ? app.stores.add(new URL("../../shop/store.json", import.meta.url)) : null;
  const wpStore = app.stores.add(new URL("../store.json", import.meta.url));
  for (const m of [...CORE_MODS, ...extraCore]) app.modules.add(new URL(`../../module/${m}/plugin.ts`, import.meta.url));
  for (const m of shopMods) shopStore!.add(m);
  for (const m of wpMods) wpStore.add(m);
  try {
    await app.init();
    await fn(app);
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

const wxrDoc = (items: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel><title>Site</title><link>https://old.test/</link>${items}</channel>
</rss>`;

const wxrItem = (
  id: number,
  title: string,
  slug: string,
  body: string,
  { status = "publish", password = "", lang = "", group = "", type = "page", extra = "" } = {},
) => `<item>
  <title>${title}</title><link>https://old.test/${lang ? `${lang}/` : ""}${slug}/</link>
  <wp:post_id>${id}</wp:post_id><wp:post_type>${type}</wp:post_type><wp:status>${status}</wp:status>
  <wp:post_name>${slug}</wp:post_name>${password ? `<wp:post_password>${password}</wp:post_password>` : ""}
  ${lang ? `<category domain="language" nicename="${lang}">${lang}</category>` : ""}
  ${group ? `<category domain="post_translations" nicename="${group}">${group}</category>` : ""}
  <content:encoded><![CDATA[${body}]]></content:encoded>${extra}
</item>`;

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");

async function unlockPage(app: App, url: string, password: string): Promise<{ status: number; cookie: string }> {
  const get = await app.fetch(new Request(url));
  const html = await get.text();
  await new Promise((r) => setTimeout(r, 100));
  const token = html.match(/name="?csrfToken"? value="([^"]+)"/)?.[1] ?? "";
  let cookie = cookiesOf(get);
  const res = await app.fetch(new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "same-origin",
      origin: new URL(url).origin,
      cookie,
    },
    body: new URLSearchParams({ csrfToken: token, wp_page_password: password }).toString(),
  }));
  cookie = cookiesOf(res) || cookie;
  return { status: res.status, cookie };
}

test("finding 1: strictest protection wins across Polylang translations and reports conflict", async () => {
  await withWpApp(["wp.import", "wp.password", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings.core.langs("de,en");

    // Case A: DE published, EN private -> strictest (private) wins, reported
    const xmlA = wxrDoc(
      wxrItem(10, "Über uns", "ueber-uns", "<p>Hallo Welt</p>", { lang: "de", group: "pll_about" }) +
      wxrItem(11, "About us", "about-us", "<p>Hello World</p>", { status: "private", lang: "en", group: "pll_about" }),
    );
    const resA = await importWxr(app, xmlA, { lang: "de" }) as Record<string, unknown>;
    const pageA = await cms(app).node((resA.pageIds as number[])[0]);
    const enUrl = await pageA.urlSeo("en");
    const enRes = await app.fetch(new Request(`https://example.test/${enUrl}`));
    assertEquals(enRes.status, 401);
    assert(!(await enRes.text()).includes("Hello World"));
    const apiRes = await app.fetch(new Request(`https://example.test/api/cms/node/${pageA.id}/html`));
    assert(apiRes.status === 401 || apiRes.status === 403);
    const sitemap = await (await app.fetch(new Request("https://example.test/sitemap.xml"))).text();
    assert(!sitemap.includes(enUrl));
    assert(Array.isArray(resA.accessConflicts) && resA.accessConflicts.length === 1);

    // Case B: DE published, EN password -> password applies to page and conflict is reported
    const xmlB = wxrDoc(
      wxrItem(20, "Team DE", "team-de", "<p>Team DE Inhalt</p>", { lang: "de", group: "pll_team" }) +
      wxrItem(21, "Team EN", "team-en", "<p>Team EN Secret</p>", { password: "pw1", lang: "en", group: "pll_team" }),
    );
    const resB = await importWxr(app, xmlB, { lang: "de" }) as Record<string, unknown>;
    const pageB = await cms(app).node((resB.pageIds as number[])[0]);
    const deResB = await app.fetch(new Request(`https://example.test/${await pageB.urlSeo("de")}`));
    assertEquals(deResB.status, 401);
    assert(!(await deResB.text()).includes("Team DE Inhalt"));
    assert(Array.isArray(resB.accessConflicts) && resB.accessConflicts.length === 1);

    // Case C: different passwords across translations -> locked (access=0), never silently overwritten
    const xmlC = wxrDoc(
      wxrItem(30, "Intern DE", "intern-de", "<p>Geheim DE</p>", { password: "pw1", lang: "de", group: "pll_int" }) +
      wxrItem(31, "Internal EN", "intern-en", "<p>Secret EN</p>", { password: "pw2", lang: "en", group: "pll_int" }),
    );
    const resC = await importWxr(app, xmlC, { lang: "de" }) as Record<string, unknown>;
    const pageC = await cms(app).node((resC.pageIds as number[])[0]);
    assertEquals(Number(pageC.vs.access), 0);
    assert(Array.isArray(resC.accessConflicts) && resC.accessConflicts.length === 1);

    // Editor with rights can still open the restricted page
    const admin = Number(await app.db.table("usr").insert({ username: "editor@example.test", active: true, superuser: true }));
    const editorAccess = await runAs(app, admin, "test", () => pageA.access());
    assert(editorAccess >= 2);
  });
});

test("finding 2: re-import tightens protection and never silently loosens existing locks", async () => {
  await withWpApp(["wp.import", "wp.password", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings.core.langs("de");

    // 1. Public -> password protected on re-import
    const pubXml = wxrDoc(wxrItem(10, "Seite", "seite", "<p>Inhalt 10</p>", { lang: "de" }));
    const r1 = await importWxr(app, pubXml, { lang: "de" });
    const page = await cms(app).node(r1.pageIds[0]);
    const url = await page.urlSeo("de");
    assertEquals((await app.fetch(new Request(`https://example.test/${url}`))).status, 200);

    const pwXml = wxrDoc(wxrItem(10, "Seite", "seite", "<p>Inhalt 10</p>", { password: "secret", lang: "de" }));
    await importWxr(app, pwXml, { lang: "de" });
    const afterPw = await app.fetch(new Request(`https://example.test/${url}`));
    assertEquals(afterPw.status, 401);
    assert(!(await afterPw.text()).includes("Inhalt 10"));
    const apiPw = await app.fetch(new Request(`https://example.test/api/cms/node/${page.id}/html`));
    assert(apiPw.status === 401 || apiPw.status === 403);
    const smPw = await (await app.fetch(new Request("https://example.test/sitemap.xml"))).text();
    assert(!smPw.includes(url));

    // 2. Password protected -> public in re-import must NOT loosen protection silently
    await importWxr(app, pubXml, { lang: "de" });
    assertEquals((await app.fetch(new Request(`https://example.test/${url}`))).status, 401);

    // 3. Password protected -> private in re-import tightens to access=0
    const privXml = wxrDoc(wxrItem(10, "Seite", "seite", "<p>Inhalt 10</p>", { status: "private", lang: "de" }));
    await importWxr(app, privXml, { lang: "de" });
    assertEquals(Number((await cms(app).node(page.id)).vs.access), 0);

    // 4. Private -> public in re-import must NOT loosen access=0 silently
    await importWxr(app, pubXml, { lang: "de" });
    assertEquals(Number((await cms(app).node(page.id)).vs.access), 0);
  });
});

test("findings 3, 4, 9, 12: password gate independent of searchable, session invalidated on change, unlock/remove restores discovery", async () => {
  await withWpApp(["wp.password", "wp.workflow", "wp.taxonomy", "cms.cont.wp.blog", "cms.cont.wp.taxonomy"], async (app) => {
    const base = "https://example.test/";
    await app.settings.core.url(base);
    const root = await cms(app).node(1);
    const blog = await root.createChild({ access: 1, visible: true, searchable: true });
    await blog.title("en", "Journal");
    const blogBlock = await (await blog.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.wp.blog" });

    // Visible public control post
    const ctrl = await blog.createChild({ access: 1, visible: true, searchable: true });
    await ctrl.title("en", "PublicControl");
    await (await (await ctrl.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.text" })).text("main", "en", "ControlBody");

    // Target post
    const post = await blog.createChild({ access: 1, visible: true, searchable: true });
    await post.title("en", "CheckTitle");
    const postText = await (await post.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.text" });
    await postText.text("main", "en", "CheckBody");

    const cat = await ensureTerm(app, "category", "Club");
    await assignTerm(app, ctrl.id, cat);
    await assignTerm(app, post.id, cat);

    const searchPage = await root.createChild({ access: 1, visible: true, searchable: true });
    await searchPage.title("en", "Search");
    await (await searchPage.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.search" });

    const archPage = await root.createChild({ access: 1, visible: true, searchable: true });
    await archPage.title("en", "Archive");
    await (await archPage.cont("main", "cms.cont.flexible")).createCont({
      module: "cms.cont.wp.taxonomy",
      settings: { mode: "archive", taxonomy: "category" },
    });

    const postUrl = base + await post.urlSeo("en");
    const postPath = await post.urlSeo("en");
    const blogUrl = base + await blog.urlSeo("en");
    const searchUrl = base + await searchPage.urlSeo("en");
    const archUrl = base + await archPage.urlSeo("en");

    const surface = async (needle: string, searchQ: string) => {
      const mainOf = (h: string) => h.match(/<main\b[^]*?<\/main>/)?.[0] ?? h;
      const [sr, ar, js, rs, sm] = await Promise.all([
        app.fetch(new Request(`${searchUrl}?cms_search=${searchQ}`)).then((r) => r.text()),
        app.fetch(new Request(archUrl)).then((r) => r.text()),
        app.fetch(new Request(`${blogUrl}?wp_feed=json&wp_blog=${blogBlock.id}`)).then((r) => r.text()),
        app.fetch(new Request(`${blogUrl}?wp_feed=rss&wp_blog=${blogBlock.id}`)).then((r) => r.text()),
        app.fetch(new Request(`${base}sitemap.xml`)).then((r) => r.text()),
      ]);
      return {
        search: mainOf(sr).includes(needle),
        archive: mainOf(ar).includes(needle),
        json: js.includes(needle),
        rss: rs.includes(needle),
        sitemap: sm.includes(postPath),
      };
    };

    // Baseline: both control and target visible everywhere
    assertEquals(await surface("PublicControl", "ControlBody"), { search: true, archive: true, json: true, rss: true, sitemap: true });
    assertEquals(await surface("CheckTitle", "CheckBody"), { search: true, archive: true, json: true, rss: true, sitemap: true });

    // Finding 3 (noindex): searchable=false hides from search & sitemap, NOT from archive/feeds
    await post.set("searchable", false);
    const noindex = await surface("CheckTitle", "CheckBody");
    assertEquals(noindex.search, false);
    assertEquals(noindex.archive, true);
    assertEquals(noindex.json, true);
    assertEquals(noindex.rss, true);
    await post.set("searchable", true);

    // Finding 3 & 9: setting password MUST NOT clear searchable, yet blocks all guest surfaces
    await setPagePassword(app, post.id, "example");
    assertEquals(Boolean((await cms(app).node(post.id)).vs.searchable), true);
    assertEquals(await surface("CheckTitle", "CheckBody"), { search: false, archive: false, json: false, rss: false, sitemap: false });
    // Control post still visible
    const ctrlCheck = await surface("PublicControl", "ControlBody");
    assertEquals(ctrlCheck.search, true);
    assertEquals(ctrlCheck.archive, true);
    assertEquals(ctrlCheck.json, true);
    assertEquals(ctrlCheck.rss, true);

    // Preview token must NOT bypass password gate
    const { token } = await createPreviewToken(app, post.id);
    assertEquals((await app.fetch(new Request(`${postUrl}?wp_preview=${token}`))).status, 401);

    // Unlock session with password -> 303, then 200 with body
    const { status: unlockStatus, cookie } = await unlockPage(app, postUrl, "example");
    assertEquals(unlockStatus, 303);
    const openRes = await app.fetch(new Request(postUrl, { headers: { cookie } }));
    assertEquals(openRes.status, 200);
    assertStringIncludes(await openRes.text(), "CheckBody");

    // Finding 4: password change immediately invalidates old session (even within same second!)
    await setPagePassword(app, post.id, "changed1");
    await setPagePassword(app, post.id, "changed2");
    const stalePage = await app.fetch(new Request(postUrl, { headers: { cookie } }));
    assertEquals(stalePage.status, 401);
    assert(!(await stalePage.text()).includes("CheckBody"));
    const staleApi = await app.fetch(new Request(`${base}api/cms/node/${post.id}/html`, { headers: { cookie } }));
    assert(staleApi.status === 401 || staleApi.status === 403);

    // Editor with rights bypasses password gate
    const admin = Number(await app.db.table("usr").insert({ username: "admin@example.test", active: true, superuser: true }));
    const adminHtml = await runAs(app, admin, "test", () => post.html());
    assertStringIncludes(String(adminHtml), "CheckBody");

    // Finding 9: removing password restores all surfaces including search and sitemap
    await setPagePassword(app, post.id, "");
    assertEquals(Boolean((await cms(app).node(post.id)).vs.searchable), true);
    assertEquals(await surface("CheckTitle", "CheckBody"), { search: true, archive: true, json: true, rss: true, sitemap: true });

    // Removing password on a page that intentionally had searchable=false keeps searchable=false
    await post.set("searchable", false);
    await setPagePassword(app, post.id, "temp");
    await setPagePassword(app, post.id, "");
    assertEquals(Boolean((await cms(app).node(post.id)).vs.searchable), false);
  });
});

test("finding 5: Gutenberg self-closing dynamic block does not swallow following paragraphs", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const body = '<!-- wp:latest-posts {"postsToShow":3} /--><!-- wp:paragraph --><p>Hallo Welt</p><!-- /wp:paragraph --><!-- wp:group {"layout":{"type":"flex","justifyContent":"center"}} --><div>Ende</div><!-- /wp:group -->';
    const r = await importWxr(app, wxrDoc(wxrItem(10, "Blocks", "blocks", body, { lang: "en" })), { lang: "en" });
    const page = await cms(app).node(r.pageIds[0]);
    const html = await (await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`))).text();
    assertStringIncludes(html, "Hallo Welt");
    assertStringIncludes(html, "Ende");
    assertStringIncludes(html, "is-content-justification-center");
  });
});

function visibleText(html: string): string {
  const parts: string[] = [];
  let skip = 0;
  scanHtml(html, {
    onOpen(name, _a, _r, self) { if (!self && (name === "script" || name === "style")) skip++; else parts.push(" "); },
    onClose(name) { if ((name === "script" || name === "style") && skip > 0) skip--; else parts.push(" "); },
    onText(text) { if (!skip) parts.push(text); },
    onComment() {},
    onOther() {},
  });
  return parts.join("").replace(/\s+/g, " ").trim();
}

test("finding 6: classicHtml preserves intact links, containers, and custom elements while repairing broken tags", () => {
  assertEquals(classicHtml('<a href="/shop"><figure>Foto</figure></a>'), '<a href="/shop"><figure>Foto</figure></a>');
  assertEquals(classicHtml('<div class="box">A\n\nB</div>'), '<div class="box">A\n\nB</div>');
  assertEquals(classicHtml("<a-button>OK</a-button>"), "<a-button>OK</a-button>");
  assertEquals(classicHtml("<div><ul><li>A<li>B</ul></div>"), "<div><ul><li>A</li><li>B</li></ul></div>");
  assertEquals(classicHtml("<p>A <b>B</p>"), "<p>A <b>B</b></p>");

  const samples = [
    '<a href="/shop"><figure>Foto</figure></a>',
    '<div class="box">A\n\nB</div>',
    "<div><ul><li>A<li>B</ul></div>",
    "<a-button>OK</a-button>",
    "<p>A <b>B</p>",
    'First paragraph\n\n<b>Heading:\n<div>Line</p>\n<font color="red">Note</font> <center>Centered</center>\n\n<i>Tail',
    '<!-- wp:latest-posts {"postsToShow":3} /--><!-- wp:paragraph --><p>Hallo Welt</p><!-- /wp:paragraph --><!-- wp:group {"layout":{"type":"flex"}} --><div>Ende</div><!-- /wp:group -->',
    '<!-- wp:group {"broken": --><!-- wp:paragraph --><p>Safe text</p><!-- /wp:paragraph -->',
  ];
  for (const s of samples) {
    const out = /<!--\s*wp:/.test(s) ? cleanGutenbergHtml(s) : classicHtml(s);
    assertEquals(visibleText(out), visibleText(s), `Visible text changed for: ${s}`);
  }
});

test("finding 7: editorial brackets stay visible everywhere and shortcodes follow one rule", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const body = "<p>Hallo Welt [sic] [bitte ergänzen] [box]Text[/box] [bistro_hours]</p>";
    const r = await importWxr(app, wxrDoc(wxrItem(10, "Notes", "notes", body, { lang: "en" })), { lang: "en" });
    const page = await cms(app).node(r.pageIds[0]);

    // Reported shortcodes must NOT include editorial notes [sic] or [bitte]
    const reported = r.unknownShortcodes.flatMap((e) => e.shortcodes);
    assert(!reported.includes("[sic]"), `Unexpectedly reported [sic]: ${reported}`);
    assert(!reported.includes("[bitte]"), `Unexpectedly reported [bitte]: ${reported}`);
    assert(!reported.includes("[bistro_hours]"));
    assert(reported.includes("[box]"));

    // Public page keeps editorial notes and inner text of paired shortcode, hides unambiguous shortcodes
    const pageHtml = await (await app.fetch(new Request(`https://example.test/${await page.urlSeo("en")}`))).text();
    assertStringIncludes(pageHtml, "Hallo Welt [sic] [bitte ergänzen]");
    assertStringIncludes(pageHtml, "Text");
    assertStringIncludes(pageHtml, "[bistro_hours]");
    assert(!pageHtml.includes("[box]"));
    assert(!pageHtml.includes("[/box]"));

    // API contains no wp-shortcode wrappers around editorial brackets
    const apiHtml = await (await app.fetch(new Request(`https://example.test/api/cms/node/${page.id}/html`))).text();
    assert(!apiHtml.includes('wp-shortcode">[sic]'));
    assert(!apiHtml.includes('wp-shortcode">[bitte'));
  });
});

test("finding 8: classicHtml runs in linear time even on 1 MB of broken HTML", () => {
  const n = 125_000; // ~1 MB: 125k * 3 + 125k * 5 = 1,000,000 bytes
  const broken = "<b>".repeat(n) + "</em>".repeat(n);
  assert(broken.length >= 1_000_000);
  const t0 = performance.now();
  const out = classicHtml(broken);
  const elapsed = performance.now() - t0;
  assert(elapsed < 1000, `Expected linear time (<1000ms) for 1MB broken HTML, got ${elapsed.toFixed(1)}ms`);
  assert(!out.includes("</em>"));
});

test("finding 10: cms.cont.wp.blog manifest lists all locale files", async () => {
  const manifest = JSON.parse(await fs.text(new URL("../cms.cont.wp.blog/manifest.json", import.meta.url).pathname));
  const files: string[] = manifest.files ?? [];
  for (const lang of ["de", "fr", "it"]) {
    assert(files.includes(`locale/${lang}.json`), `manifest.json missing locale/${lang}.json`);
  }
});

test("finding 11: taxonomy cloud excludes private/locked counts and archive paginates after access filter", async () => {
  await withWpApp(["wp.password", "wp.taxonomy", "cms.cont.wp.taxonomy"], async (app) => {
    const base = "https://example.test/";
    await app.settings.core.url(base);
    const root = await cms(app).node(1);

    const secretTerm = await ensureTerm(app, "category", "Vorstandswechsel");
    const sharedTerm = await ensureTerm(app, "category", "Vereinsnews");

    // 1 public post (oldest ID) + 3 private/locked posts (newer IDs, sorted first by page_id DESC!)
    const pub = await root.createChild({ access: 1, visible: true, searchable: true });
    await pub.title("en", "PublicNews");
    await assignTerm(app, pub.id, sharedTerm);

    const priv1 = await root.createChild({ access: 0, visible: false, searchable: false });
    await priv1.title("en", "PrivateBoard");
    await assignTerm(app, priv1.id, secretTerm);
    await assignTerm(app, priv1.id, sharedTerm);

    const priv2 = await root.createChild({ access: 0, visible: false, searchable: false });
    await priv2.title("en", "PrivateTwo");
    await assignTerm(app, priv2.id, sharedTerm);

    const locked = await root.createChild({ access: 1, visible: true, searchable: true });
    await locked.title("en", "LockedThree");
    await assignTerm(app, locked.id, sharedTerm);
    await setPagePassword(app, locked.id, "pw");

    const cloudPage = await root.createChild({ access: 1, visible: true, searchable: true });
    await cloudPage.title("en", "Topics");
    await (await cloudPage.cont("main", "cms.cont.flexible")).createCont({
      module: "cms.cont.wp.taxonomy",
      settings: { mode: "cloud", taxonomy: "category" },
    });

    const archPage = await root.createChild({ access: 1, visible: true, searchable: true });
    await archPage.title("en", "NewsArchive");
    await (await archPage.cont("main", "cms.cont.flexible")).createCont({
      module: "cms.cont.wp.taxonomy",
      settings: { mode: "archive", taxonomy: "category", limit: 2 },
    });

    // Cloud must hide Vorstandswechsel (0 readable) and count Vereinsnews as 1 (not 4)
    const cloudHtml = await (await app.fetch(new Request(base + await cloudPage.urlSeo("en")))).text();
    assert(!cloudHtml.includes("Vorstandswechsel"), "Private-only term leaked into cloud");
    assertStringIncludes(cloudHtml, "Vereinsnews <small>1</small>");

    const terms = await (await app.fetch(new Request(base + "api/wp.taxonomy/terms?taxonomy=category"))).json();
    assertEquals(terms.map((term: { name: string; count: number }) => [term.name, term.count]), [["Vereinsnews", 1]]);

    // Archive page 1 (limit=2) must show PublicNews and NOT show empty page + Next button
    const archHtml = await (await app.fetch(new Request(base + await archPage.urlSeo("en")))).text();
    assertStringIncludes(archHtml, "PublicNews");
    assert(!archHtml.includes("PrivateBoard") && !archHtml.includes("LockedThree"));
    assert(!archHtml.includes("wp_page=2"), "Unexpected pagination when only 1 readable entry exists");
  });
});

test("finding 13: wp_robots is resolved on the page (also without wp.seo and when mainNode is a content node)", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1, visible: true, searchable: false });
    await page.title("en", "Noindex Page");
    await page.settings.wp_robots("noindex, follow");
    const cont = await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.text" });

    // Simulate a request whose mainNode is a content node inside `page`
    const usr = Number(await app.db.table("usr").insert({ username: "reader@example.test", active: true }));
    const robots = await runAs(app, usr, "test", async () => {
      const ctx = getCtx();
      cmsCtx(ctx).mainNode = cont;
      ctx.res.html.content = "<p>Hi</p>";
      await app.fire("html-ready", { ctx });
      return ctx.res.html.meta.robots;
    });
    assertEquals(robots, "noindex, follow");
  });
});

test("review 1: protected blocks never enter the public library, even on resume", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.reusable"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const block = (id: number, status: string) => wxrItem(id, "Notes", "notes-" + id, "Minutes" + id, { type: "wp_block", status });
    const page = (id: number, ref: number, status: string) =>
      wxrItem(id, "Page", "page-" + id, 'Before<!-- wp:block {"ref":' + ref + '} /-->After', { status });
    const cm = cms(app);
    await importWxr(app, wxrDoc(block(10, "publish") + page(11, 10, "publish")));
    const old = (await cm.nodeByPath(["system", "reusable", "notes-10"]))!;
    assertEquals(Number(old.vs.access), 1);
    const r = await importWxr(app, wxrDoc(block(10, "private") + block(20, "private") + page(21, 20, "private") + page(22, 20, "publish")));
    assertEquals(Number((await cm.node(old.id)).vs.access), 0);
    assert(!await cm.nodeByPath(["system", "reusable", "notes-20"]));
    assert(r.accessConflicts.length >= 2);
    for (const id of [old.id, r.pageIds[0]]) {
      const res = await app.fetch(new Request("https://example.test/api/cms/node/" + id + "/html"));
      assertEquals(res.status, 403);
    }
    const read = async (id: number) => (await app.fetch(new Request("https://example.test/" + await (await cm.node(id)).urlSeo("en")))).text();
    assert(!(await read((await cm.nodeByPath(["system", "reusable"]))!.id)).includes("Minutes"));
    assert(!(await read(r.pageIds[1])).includes("Minutes"));
    assertStringIncludes(await read(r.pageIds[1]), "After");
    const admin = Number(await app.db.table("usr").insert({ username: "manager", active: true, superuser: true }));
    const html = await runAs(app, admin, "test", async () => String(await (await cm.node(r.pageIds[0])).html()));
    assertStringIncludes(html, "Minutes20");
  });
});

test("review 4: a closing tag belongs to the same buffer as its opening tag", () => {
  for (const block of ['<a href="x"><div>A</div> B</a>', "<script>let x=1</script>", "<style>a{}</style>", "<div>A</div>"]) {
    assertEquals(classicHtml(block + " C"), block + "<p>C</p>");
  }
  assertEquals(classicHtml("<textarea>a\n\nb</textarea>"), "<textarea>a\n\nb</textarea>");
});

test("review 5: escaped, editorial and textarea shortcodes are literal", () => {
  const src = '[[my_gallery]] [todo_later] [sic] [[foo a="yes"]] <textarea>[a_b] [x /]</textarea> [box]OK[/box] [box]';
  const result = processShortcodes(src);
  assertEquals(stripShortcodes(result.html), '[my_gallery] [todo_later] [sic] [foo a="yes"] <textarea>[a_b] [x /]</textarea> OK [box]');
  assertEquals(result.shortcodes, ["[box]"]);
});

test("review 6: consecutive markers and unclosed spans have bounded cost", () => {
  const marker = '<span class="wp-shortcode">[x /]</span>';
  const start = performance.now();
  assertEquals(stripShortcodes("<p>" + marker.repeat(24000) + "End</p>"), "<p>End</p>");
  assertEquals(stripShortcodes("<p> " + marker + marker + " </p>"), "");
  const broken = '<span class="wp-shortcode">'.repeat(8000);
  assertEquals(stripShortcodes(broken), broken);
  assert(performance.now() - start < 700);
});

test("review 7: new translation before known page reuses its texts and restrictions", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,en");
    const en = wxrItem(81, "English", "english", "EnglishBody", { lang: "en", group: "about" });
    const de = wxrItem(82, "Deutsch", "deutsch", "DeutschText", { lang: "de", group: "about", status: "private" });
    const first = await importWxr(app, wxrDoc(en));
    const second = await importWxr(app, wxrDoc(de + en));
    assertEquals(second.pageIds, first.pageIds);
    const page = await cms(app).node(first.pageIds[0]);
    assertEquals(Number(page.vs.access), 0);
    assertEquals(await page.title("de"), "Deutsch");
    assertEquals(await page.title("en"), "English");
    const sections = [...(await (await page.cont("main", "cms.cont.flexible")).conts()).values()];
    assertEquals(sections.length, 1);
    const text = await (await sections[0].cont("main", "cms.cont.text")).text("main");
    assertStringIncludes(String(await text.lang("de").get()), "DeutschText");
    assertStringIncludes(String(await text.lang("en").get()), "EnglishBody");
  });
});

test("review 1: private media, inherited media, form and menu are not published", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const media = (id: number, status: string) => wxrItem(id, "Image", "pic", "", {
      status, type: "attachment", extra: '<wp:post_parent>10</wp:post_parent><wp:attachment_url>https://old.test/pic.jpg</wp:attachment_url><excerpt:encoded>MembersOnly</excerpt:encoded>',
    });
    const doc = wxrDoc(wxrItem(10, "Private", "private", "Body", { status: "private" }) +
      media(11, "private") + media(12, "inherit") +
      wxrItem(13, "Form", "form", "[text PrivateName]", { type: "wpcf7_contact_form", password: "pw" }) +
      wxrItem(14, "Menu", "menu", "", { type: "nav_menu_item", status: "private" }) +
      wxrItem(15, "Page", "gallery", '[gallery ids="11,12"] [contact-form-7 id="13"]'));
    const r = await importWxr(app, doc);
    const res = await app.fetch(new Request("https://example.test/api/cms/node/" + r.pageIds[1] + "/html"));
    assertEquals(res.status, 200);
    const html = await res.text();
    assert(!html.includes("MembersOnly") && !html.includes("PrivateName"));
    assertEquals(r.accessConflicts.length, 4);
  });
});

test("review 7: conflicting existing translation targets stay separate and locked", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,en");
    const doc = (group: string) => wxrDoc(wxrItem(1, "One", "one", "Body", { lang: "en", group }) +
      wxrItem(2, "Zwei", "zwei", "Text", { lang: "de", group }));
    await importWxr(app, doc(""));
    const result = await importWxr(app, doc("shared"));
    assertEquals(result.pageIds.length, 2);
    assert(result.accessConflicts.some(c => c.reason.includes("targets")));
    for (const id of result.pageIds) assertEquals(Number((await cms(app).node(id)).vs.access), 0);
  });
});

test("review 1: resume closes a previously inlined block, including comments", async () => {
  await withWpApp(["wp.import", "wp.comments"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const extra = "<wp:comment><wp:comment_content>CommentBody</wp:comment_content><wp:comment_approved>1</wp:comment_approved></wp:comment>";
    const doc = (password: string) => wxrDoc(wxrItem(20, "Notes", "notes", "Body", { type: "wp_block", password }) +
      wxrItem(21, "Page", "page", '<!-- wp:block {"ref":20} /-->', { extra }));
    const { pageIds: [id] } = await importWxr(app, doc(""));
    const comments = () => app.fetch(new Request("https://example.test/api/wp.comments/list/" + id));
    assertStringIncludes(await (await comments()).text(), "CommentBody");
    const r = await importWxr(app, doc("secret"));
    assertEquals((await comments()).status, 403);
    assert(r.accessConflicts.some(c => c.pageId === id));
  });
});

test("review 1: an image widget must not fall back to the URL of a protected attachment", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const url = "https://old.test/hidden.jpg";
    const widget = [{ elType: "widget", widgetType: "image", settings: { image: { id: 7, url } } }];
    const meta = (key: string, value: string) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value>${value}</wp:meta_value></wp:postmeta>`;
    const { pageIds: [id] } = await importWxr(app, wxrDoc(
      wxrItem(7, "File", "file", "", { type: "attachment", password: "pw", extra: "<wp:attachment_url>" + url + "</wp:attachment_url>" }) +
      wxrItem(8, "Page", "page", `<img src="${url}">`, { extra: meta("_elementor_edit_mode", "builder") + meta("_elementor_data", JSON.stringify(widget)) })));
    const res = await app.fetch(new Request("https://example.test/api/cms/node/" + id + "/html"));
    assertEquals(res.status, 200);
    assert(!(await res.text()).includes("hidden.jpg"));
  });
});

test("review 2: preview of the shared page cannot unlock an explicitly private content node", async () => {
  await withWpApp(["wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const page = await (await cms(app).node(1)).createChild({ access: 1 });
    const child = await (await page.cont("main", "cms.cont.flexible")).createCont({ module: "cms.cont.text", access: 0 });
    await child.text("main", "en", "ProtectedContent");
    const { token } = await createPreviewToken(app, page.id);
    const res = await app.fetch(new Request("https://example.test/" + await page.urlSeo("en") + "?wp_preview=" + token));
    assertEquals(res.status, 200);
    assert(!(await res.text()).includes("ProtectedContent"));
  });
});

test("review 5: literal examples survive the specialized importers", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const body = '[[vc_separator]] <textarea>[vc_btn title="Stay"]</textarea> <code>[embed]https://example.test/test[/embed]</code> [vc_btn title="BuyNow"]';
    const { pageIds: [id] } = await importWxr(app, wxrDoc(wxrItem(1, "Examples", "examples", body)));
    const res = await app.fetch(new Request("https://example.test/api/cms/node/" + id + "/html"));
    const html = await res.text();
    assertStringIncludes(html, "[vc_separator]");
    assertStringIncludes(html, "BuyNow");
    // The CMS default output policy removes form controls. Check the original stored value.
    const flex = await (await cms(app).node(id)).cont("main", "cms.cont.flexible");
    const [section] = (await flex.conts()).values();
    const text = await (await section.cont("main", "cms.cont.text")).text("main");
    assertStringIncludes(String(await text.lang("en").get()), '<textarea>[vc_btn title="Stay"]</textarea>');
    assertStringIncludes(html, "[embed]https://example.test/test[/embed]");
  });
});

test("review 5: ambiguous or incomplete embeds keep the original text", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const body = '<!-- wp:embed --><p>Keep this</p><!-- /wp:embed --> [embed]notes[/embed]';
    const { pageIds: [id] } = await importWxr(app, wxrDoc(wxrItem(2, "Notes", "notes", body)));
    const html = await (await app.fetch(new Request("https://example.test/api/cms/node/" + id + "/html"))).text();
    assertStringIncludes(html, "Keep this");
    assertStringIncludes(html, "notes");
  });
});

test("review 6: unfinished form, caption and builder tags stop at the next opener", () => {
  const t = performance.now();
  const caption = "[caption]<img>".repeat(4000);
  const builder = "[vc_btn ".repeat(4000);
  assertEquals(cf7Fields("[text test ".repeat(4000)).fields, []);
  assertEquals(captions(caption), caption);
  assertEquals(builderShortcodes(builder), builder);
  assert(performance.now() - t < 500);
  assertStringIncludes(builderShortcodes('[vc_btn broken [vc_separator]'), "[vc_btn broken ");
});

test("review 1: a public thumbnail cannot grant access to a newly protected file", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const base = "https://example.test/";
    await app.settings.core.url(base);
    const dir = await fs.tempDir();
    try {
      await fs.write(dir + "/picture.txt", "PictureBody");
      const meta = (key: string, value: string) => `<wp:postmeta><wp:meta_key>${key}</wp:meta_key><wp:meta_value>${value}</wp:meta_value></wp:postmeta>`;
      const doc = (status: string) => wxrDoc(wxrItem(7, "File", "file", "", {
        type: "attachment", status, extra: "<wp:attachment_url>https://old.test/picture.txt</wp:attachment_url>" + meta("_wp_attached_file", "picture.txt"),
      }) + wxrItem(8, "Page", "page", "Body", { extra: meta("_thumbnail_id", "7") }));
      await importWxr(app, doc("inherit"), { uploadsDir: dir });
      const id = Number(await app.db.one`SELECT target_id FROM wp_import_map WHERE kind = ${"media"}`);
      const url = new URL(await (await app.dbFiles.file(id)).url(), base);
      const get = () => app.fetch(new Request(url));
      assertEquals(await (await get()).text(), "PictureBody");
      const update = await importWxr(app, doc("private"));
      assert((await get()).status >= 400);
      assert(update.accessConflicts.some(c => c.title === "Page"));
      assertEquals((await app.fetch(new Request(base + "api/cms/node/" + update.pageIds[0] + "/html"))).status, 200);
      // An older partial export must not grant access again via a new thumbnail.
      await importWxr(app, doc("inherit").replace("<wp:post_id>8", "<wp:post_id>9"), { uploadsDir: dir });
      assert((await get()).status >= 400);
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  });
});

test("review 1: mixed-language protection also applies to inherited media", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.langs("de,en");
    const { accessConflicts } = await importWxr(app, wxrDoc(
      wxrItem(5, "DE", "de", "Text", { lang: "de", group: "team" }) +
      wxrItem(6, "EN", "en", "Body", { lang: "en", group: "team", password: "pw" }) +
      wxrItem(7, "Gallery", "img", "", { type: "attachment", status: "inherit", extra: "<wp:post_parent>5</wp:post_parent><wp:attachment_url>https://old.test/img.jpg</wp:attachment_url>" })));
    assert(accessConflicts.some(c => c.title === "Attachment 7"));
  });
});

test("review 1: resume cannot leave trashed pages or rescheduled articles public", async () => {
  await withWpApp(["wp.import"], async (app) => {
    const doc = (update: boolean) => wxrDoc(
      wxrItem(1, "One", "one", "Body", { status: update ? "trash" : "publish" }) +
      wxrItem(2, "Two", "two", "Text", { type: "post", status: update ? "future" : "publish",
        extra: update ? "<wp:post_date_gmt>2099-01-01 00:00:00</wp:post_date_gmt>" : "" }));
    const { pageIds } = await importWxr(app, doc(false));
    const result = await importWxr(app, doc(true));
    for (const id of pageIds) {
      const res = await app.fetch(new Request("https://example.test/api/cms/node/" + id + "/html"));
      assertEquals(res.status, 403);
    }
    assert(result.accessConflicts.some(c => c.pageId === pageIds[0]));
  });
});

test("review 5: escaped pairs are literal even beside executable pairs", () => {
  const result = processShortcodes("[[note]Text[/note]] [note]Visible[/note]");
  assertEquals(stripShortcodes(result.html), "[note]Text[/note] Visible");
});

const TINY_PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="), (c) => c.charCodeAt(0));
const wxrMeta = (pairs: Record<string, string>) => Object.entries(pairs).map(([k, v]) =>
  `<wp:postmeta><wp:meta_key>${k}</wp:meta_key><wp:meta_value><![CDATA[${v}]]></wp:meta_value></wp:postmeta>`).join("");

test("review 4 / muss 1 + alignwide: broken or nested code tags do not swallow following content and code blocks keep alignwide", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const att = wxrItem(200, "GalImg", "gal-img", "", {
      type: "attachment", status: "inherit",
      extra: "<wp:attachment_url>https://old.test/img.png</wp:attachment_url>",
    });
    const form = wxrItem(201, "Contact", "contact", '[text* your-name] [submit "AfterBrokenBtn"]', { type: "wpcf7_contact_form" });
    const preCode = wxrItem(202, "PreCode", "pre-code",
      `<pre><code>let x = a[0];</pre>\n[gallery ids="200"]\n[contact-form-7 id="201"]\n[vc_btn title="BtnPreCode" link="url:https%3A%2F%2Fexample.com"]`);
    const codePre = wxrItem(203, "CodePre", "code-pre",
      `<p><code>Use <pre> tag</code></p>\n[contact-form-7 id="201"]\n[vc_btn title="BtnCodePre" link="url:https%3A%2F%2Fexample.com"]`);
    const unclosed = wxrItem(204, "Unclosed", "unclosed",
      `<p>See <code>a[0]</p>\n[contact-form-7 id="201"]\n[vc_btn title="BtnUnclosed" link="url:https%3A%2F%2Fexample.com"]`);
    const alignWide = wxrItem(205, "AlignWide", "align-wide",
      `<!-- wp:code {"align":"wide"} -->\n<pre class="wp-block-code"><code>a[0]</code></pre>\n<!-- /wp:code -->`);

    await importWxr(app, wxrDoc(att + form + preCode + codePre + unclosed + alignWide));

    const htmlA = await (await app.fetch(new Request("https://example.test/en/pre-code"))).text();
    assertStringIncludes(htmlA, "wp-block-gallery");
    assertStringIncludes(htmlA, "AfterBrokenBtn");
    assertStringIncludes(htmlA, "BtnPreCode");

    const htmlB = await (await app.fetch(new Request("https://example.test/en/code-pre"))).text();
    assertStringIncludes(htmlB, "AfterBrokenBtn");
    assertStringIncludes(htmlB, "BtnCodePre");

    const htmlC = await (await app.fetch(new Request("https://example.test/en/unclosed"))).text();
    assertStringIncludes(htmlC, "AfterBrokenBtn");
    assertStringIncludes(htmlC, "BtnUnclosed");

    const htmlD = await (await app.fetch(new Request("https://example.test/en/align-wide"))).text();
    assertStringIncludes(htmlD, "alignwide");
    assertStringIncludes(htmlD, "<code>a[0]</code>");

    // processShortcodes also recovers from broken/nested skip tags
    const sc = processShortcodes("<pre><code>a[0];</pre> [box]Text[/box]");
    assertEquals(sc.shortcodes, ["[box]"]);
  }, ["cms.cont.section", "cms.cont.form", "cms.cont.form.fields"]);
});

test("review 4 / muss 2: older export does not reopen locked CF7 forms, inlined blocks, or library blocks on new pages", async () => {
  // Case A: CF7 form + inlined wp_block (without cms.cont.wp.reusable)
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const fPub = wxrItem(30, "F30", "f30", '[text* n] [submit "SecretF30"]', { type: "wpcf7_contact_form" });
    const fPriv = wxrItem(30, "F30", "f30", '[text* n] [submit "SecretF30"]', { type: "wpcf7_contact_form", status: "private" });
    const bPub = wxrItem(70, "B70", "b70", "<p>SECRET_B70</p>", { type: "wp_block" });
    const bPriv = wxrItem(70, "B70", "b70", "<p>SECRET_B70</p>", { type: "wp_block", status: "private" });
    const p1 = wxrItem(1, "P1", "p1", '[contact-form-7 id="30"]\n<!-- wp:block {"ref":70} /-->');
    const p2 = wxrItem(2, "P2", "p2", '[contact-form-7 id="30"]\n<!-- wp:block {"ref":70} /-->');

    await importWxr(app, wxrDoc(fPub + bPub + p1));
    await importWxr(app, wxrDoc(fPriv + bPriv));
    // Older export where f30 and b70 are publish again + new page p2
    await importWxr(app, wxrDoc(fPub + bPub + p1 + p2));

    const html2 = await (await app.fetch(new Request("https://example.test/en/p2"))).text();
    assert(!html2.includes("SecretF30"), "Older export reopened locked CF7 form on new page");
    assert(!html2.includes("SECRET_B70"), "Older export reopened locked inlined wp_block on new page");
  }, ["cms.cont.section", "cms.cont.form", "cms.cont.form.fields"]);

  // Case B: library wp_block (with cms.cont.wp.reusable)
  await withWpApp(["wp.import", "cms.cont.wp.reusable"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const bPub = wxrItem(80, "Lib80", "lib-80", "<p>SECRET_LIB_80</p>", { type: "wp_block" });
    const bPriv = wxrItem(80, "Lib80", "lib-80", "<p>SECRET_LIB_80</p>", { type: "wp_block", status: "private" });
    const p1 = wxrItem(1, "P1", "p1", '<!-- wp:block {"ref":80} /-->');
    const p2 = wxrItem(2, "P2", "p2", '<!-- wp:block {"ref":80} /-->');

    await importWxr(app, wxrDoc(bPub + p1));
    await importWxr(app, wxrDoc(bPriv));
    const r3 = await importWxr(app, wxrDoc(bPub + p1 + p2));
    const html2 = await (await app.fetch(new Request("https://example.test/en/p2"))).text();
    assert(!html2.includes("SECRET_LIB_80"), "Older export reopened locked library wp_block on new page");
    assert(r3.accessConflicts.some((c) => c.title.includes("Lib80")));
  }, ["cms.cont.section"]);
});

test("review 4 / muss 3: old wp_import_map without new kinds clearly reports unmappable protected items with title", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.reusable"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const fPub = wxrItem(30, "OldForm30", "old-form-30", '[text* f] [submit "OldFormSecret"]', { type: "wpcf7_contact_form" });
    const bOld = wxrItem(40, "OldLibBlk", "old-lib-blk", "<p>OLD_LIB_SECRET</p>", { type: "wp_block" });
    const bNew = wxrItem(41, "NewLibBlk", "new-lib-blk", "<p>NEW_LIB_PUB</p>", { type: "wp_block" });
    const pgOld = wxrItem(50, "OldHost", "old-host", '[contact-form-7 id="30"]\n<!-- wp:block {"ref":40} /-->');
    const pgNew = wxrItem(51, "NewHost", "new-host", '<!-- wp:block {"ref":41} /-->');
    const prod = wxrItem(60, "OldProd", "old-prod", "<p>OLD_PROD</p>", { type: "product", extra: wxrMeta({ _price: "10" }) });
    const vari = wxrItem(61, "OldProd - S", "old-prod-s", "", {
      type: "product_variation", extra: "<wp:post_parent>60</wp:post_parent>" + wxrMeta({ _price: "10", attribute_size: "S" }),
    });

    await importWxr(app, wxrDoc(fPub + bOld + pgOld + prod + vari));
    // Simulate pre-refactor wp_import_map (only page/product/media)
    await app.db.exec`DELETE FROM wp_import_map WHERE kind NOT IN (${"page"}, ${"product"}, ${"media"})`;
    // Even after a newer block is imported post-upgrade, OldLibBlk still lacks a map entry
    await importWxr(app, wxrDoc(bNew + pgNew));

    const fPriv = wxrItem(30, "OldForm30", "old-form-30", '[text* f] [submit "OldFormSecret"]', { type: "wpcf7_contact_form", status: "private" });
    const bPriv = wxrItem(40, "OldLibBlk", "old-lib-blk", "<p>OLD_LIB_SECRET</p>", { type: "wp_block", status: "private" });
    const vPriv = wxrItem(61, "OldProd - S", "old-prod-s", "", {
      type: "product_variation", status: "private", extra: "<wp:post_parent>60</wp:post_parent>",
    });
    const res = await importWxr(app, wxrDoc(fPriv + bPriv + pgOld + bNew + pgNew + prod + vPriv));

    const reasons = (title: string) => res.accessConflicts.filter((c) => c.title === title).map((c) => c.reason);
    assert(reasons("OldForm30").some((r) => r.includes("could not be locked")), `Expected clear warning for OldForm30, got ${JSON.stringify(res.accessConflicts)}`);
    assert(reasons("OldLibBlk").some((r) => r.includes("could not be locked")), `Expected clear warning for OldLibBlk, got ${JSON.stringify(res.accessConflicts)}`);
    assert(reasons("OldProd - S").some((r) => r.includes("could not be locked")), `Expected clear warning for OldProd - S, got ${JSON.stringify(res.accessConflicts)}`);
  }, ["cms.cont.section", "cms.cont.form", "cms.cont.form.fields"], ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("review 4 / muss 4 + product thumb title: unlinking protected thumbnail clears file cache (og:image) and reports product title", async () => {
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const dir = await fs.tempDir({ prefix: "qino-wp-thumb-" });
    try {
      await fs.write(dir + "/shared.png", TINY_PNG);
      const att = wxrItem(12, "SharedImg", "shared-img", "", {
        type: "attachment", status: "inherit",
        extra: "<wp:post_parent>10</wp:post_parent><wp:attachment_url>https://old.test/wp-content/uploads/shared.png</wp:attachment_url>"
          + wxrMeta({ _wp_attached_file: "shared.png" }),
      });
      const ownerPub = wxrItem(10, "OwnerTen", "owner-ten", "<p>Owner</p>", { extra: wxrMeta({ _thumbnail_id: "12" }) });
      const ownerPriv = wxrItem(10, "OwnerTen", "owner-ten", "<p>Owner</p>", { status: "private", extra: wxrMeta({ _thumbnail_id: "12" }) });
      const innocent = wxrItem(11, "InnocentEleven", "innocent-eleven", "<p>Public</p>", { extra: wxrMeta({ _thumbnail_id: "12" }) });
      const product = wxrItem(13, "PublicChair", "public-chair", "<p>Chair</p>", {
        type: "product", extra: wxrMeta({ _price: "42", _thumbnail_id: "12" }),
      });

      await importWxr(app, wxrDoc(ownerPub + innocent + product + att), { uploadsDir: dir });
      const p11Id = Number(await app.db.one`SELECT target_id FROM wp_import_map WHERE kind = ${"page"} AND orig_id = 11`);
      // Warm file cache & verify og:image is present before lock
      const beforeHtml = await (await app.fetch(new Request("https://example.test/en/innocent-eleven"))).text();
      assertStringIncludes(beforeHtml, "og:image");
      assertEquals((await (await cms(app).node(p11Id)).files()).size, 1);

      const res2 = await importWxr(app, wxrDoc(ownerPriv + innocent + product + att), { uploadsDir: dir });
      // File cache cleared in same process -> no stale og:image
      assertEquals((await (await cms(app).node(p11Id)).files()).size, 0);
      const afterHtml = await (await app.fetch(new Request("https://example.test/en/innocent-eleven"))).text();
      assert(!afterHtml.includes("shared.png"), `Stale og:image still references locked file: ${afterHtml.match(/og:image[^>]+/)?.[0]}`);
      // Product thumbnail unlink reports product title, not "Shop"
      const unlinked = res2.accessConflicts.filter((c) => c.reason === "protected attachment unlinked").map((c) => c.title);
      assert(unlinked.includes("InnocentEleven"), `Expected InnocentEleven in ${JSON.stringify(unlinked)}`);
      assert(unlinked.includes("PublicChair"), `Expected PublicChair (not Shop) in ${JSON.stringify(unlinked)}`);
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  }, ["cms.cont.section"], ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);
});

test("review 4 / muss 5: deactivated CPT turned private or future is locked on re-import", async () => {
  await withWpApp(["wp.import", "wp.acf", "cms.cont.wp.acf"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await importDefinitions(app, [{
      key: "group_cpt_ev", title: "Events", active: true, post_type: "wp_event",
      location: [[{ param: "post_type", operator: "==", value: "wp_event" }]], fields: [],
    }]);
    const ev1 = wxrItem(500, "EventPriv", "event-priv", "<p>EVENT_SECRET_1</p>", { type: "wp_event" });
    const ev2 = wxrItem(501, "EventFut", "event-fut", "<p>EVENT_SECRET_2</p>", { type: "wp_event" });
    await importWxr(app, wxrDoc(ev1 + ev2));
    assertEquals((await app.fetch(new Request("https://example.test/en/event-priv"))).status, 200);
    assertEquals((await app.fetch(new Request("https://example.test/en/event-fut"))).status, 200);

    // Deactivate CPT definition before Run 2
    await importDefinitions(app, [{
      key: "group_cpt_ev", title: "Events", active: false, post_type: "wp_event",
      location: [[{ param: "post_type", operator: "==", value: "wp_event" }]], fields: [],
    }]);
    const ev1Priv = wxrItem(500, "EventPriv", "event-priv", "<p>EVENT_SECRET_1</p>", { type: "wp_event", status: "private" });
    const ev2Fut = wxrItem(501, "EventFut", "event-fut", "<p>EVENT_SECRET_2</p>", {
      type: "wp_event", status: "future", extra: "<wp:post_date_gmt>2099-01-01 00:00:00</wp:post_date_gmt>",
    });
    const res = await importWxr(app, wxrDoc(ev1Priv + ev2Fut));
    const r1 = await app.fetch(new Request("https://example.test/en/event-priv"));
    const r2 = await app.fetch(new Request("https://example.test/en/event-fut"));
    assertEquals(r1.status, 401);
    assertEquals(r2.status, 401);
    assert(!(await r1.text()).includes("EVENT_SECRET_1"));
    assert(!(await r2.text()).includes("EVENT_SECRET_2"));
    assert(res.accessConflicts.some((c) => c.title === "EventPriv"));
    assert(res.accessConflicts.some((c) => c.title === "EventFut"));
  }, ["cms.cont.section"]);
});

test("review 4 / taxonomy API: visibleTerms avoids per-node SQL queries while enforcing all access rules", async () => {
  await withWpApp(["wp.taxonomy", "wp.password", "wp.workflow"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const root = await cms(app).node(1);
    const catPub = await ensureTerm(app, "category", "Public");
    const catSec = await ensureTerm(app, "category", "SecretOnly");
    const future = Math.floor(Date.now() / 1000) + 86400;

    for (let i = 0; i < 30; i++) {
      const p = await root.createChild({ access: 1, visible: true, searchable: true });
      await p.title("en", `Pub ${i}`);
      await assignTerm(app, p.id, catPub);
    }
    for (let i = 0; i < 5; i++) {
      const p = await root.createChild({ access: 0, visible: false, searchable: false });
      await p.title("en", `Priv ${i}`);
      await assignTerm(app, p.id, catPub);
      await assignTerm(app, p.id, catSec);
    }
    for (let i = 0; i < 3; i++) {
      const p = await root.createChild({ access: 1, visible: true, searchable: true, online_start: future });
      await p.title("en", `Fut ${i}`);
      await assignTerm(app, p.id, catPub);
    }
    for (let i = 0; i < 2; i++) {
      const p = await root.createChild({ access: 1, visible: true, searchable: true });
      await p.title("en", `Pw ${i}`);
      await assignTerm(app, p.id, catPub);
      await setPagePassword(app, p.id, "pw");
    }

    // Warm up one-time app/settings caches, then clear the CMS node cache to test cold per-node queries.
    await (await app.fetch(new Request("https://example.test/api/wp.taxonomy/terms?taxonomy=category"))).text();
    cms(app).clearCache();
    let queries = 0;
    const origQuery = app.db.query.bind(app.db);
    app.db.query = ((...args: Parameters<typeof origQuery>) => {
      queries++;
      return origQuery(...args);
    }) as typeof app.db.query;
    let terms: { slug: string; count: number }[];
    try {
      const res = await app.fetch(new Request("https://example.test/api/wp.taxonomy/terms?taxonomy=category"));
      assertEquals(res.status, 200);
      terms = await res.json();
    } finally {
      app.db.query = origQuery;
    }
    assertEquals(terms.map((t) => [t.slug, t.count]), [["public", 30]]);
    assert(queries < 12, `Expected O(1) SQL queries without per-node lookups, got ${queries} queries for 40 posts`);

    // Logged-in superuser still sees private & password-protected online posts (SQL guest filter does not hide them)
    const admin = Number(await app.db.table("usr").insert({ username: "taxadmin@example.test", active: true, superuser: true }));
    const adminTerms = await runAs(app, admin, "test", () =>
      import("../wp.taxonomy/mod.ts").then((m) => m.visibleTerms(app, "category")));
    assertEquals(adminTerms.map((t) => [t.slug, t.count]), [["public", 37], ["secretonly", 5]]);
  });
});

test("self-audit / class matrix: every wp_import_map kind stays closed across first, second, partial, older, and Polylang/missed-future imports", async () => {
  // Matrix covers all 6 wp_import_map kinds:
  //   1. page (post/page + CPT + Polylang + missed-schedule future)
  //   2. product (catalog + exclude-from-catalog)
  //   3. variation
  //   4. media (standalone + inherited + shared thumbnail)
  //   5. block (system/reusable library + Polylang block)
  //   6. copy:* (CF7 form + Polylang CF7 form + inlined wp_block)
  // across: first import, second full import, partial export, and older export (+ new referencing pages).
  await withWpApp(["wp.import", "wp.password", "wp.workflow", "wp.acf", "cms.cont.wp.acf", "cms.cont.wp.reusable", "wp.shop_extras"], async (app) => {
    await app.settings.core.url("https://example.test/");
    await app.settings.core.langs("de,en");
    const dir = await fs.tempDir({ prefix: "qino-wp-matrix-" });
    try {
      await fs.write(dir + "/m1.png", TINY_PNG);
      await fs.write(dir + "/m2.png", TINY_PNG);
      await importDefinitions(app, [{
        key: "group_mx_cpt", title: "Cpt", active: true, post_type: "mx_item",
        location: [[{ param: "post_type", operator: "==", value: "mx_item" }]], fields: [],
      }]);

      const get = async (path: string) => {
        const res = await app.fetch(new Request(`https://example.test/${path.replace(/^\/+/, "")}`));
        return { status: res.status, text: await res.text() };
      };
      const mapTarget = async (kind: string, origId: number) =>
        Number(await app.db.one`SELECT target_id FROM wp_import_map WHERE kind = ${kind} AND orig_id = ${origId}`) || 0;

      // === 1. FIRST IMPORT ===
      // Initial protected items (including missed-schedule future + Polylang-mixed wp_block and CF7 form)
      const initProtected =
        wxrItem(10, "InitPrivPage", "init-priv-page", "<p>INIT_PRIV_PAGE</p>", { status: "private", lang: "en" }) +
        wxrItem(11, "MissedFuture", "missed-future", "<p>MISSED_FUTURE_BODY</p>", {
          type: "post", status: "future", lang: "en", extra: "<wp:post_date_gmt>2020-01-01 00:00:00</wp:post_date_gmt>",
        }) +
        wxrItem(12, "InitPrivProd", "init-priv-prod", "<p>INIT_PRIV_PROD</p>", { type: "product", status: "private", extra: wxrMeta({ _price: "10" }) }) +
        wxrItem(13, "InitPrivMedia", "init-priv-media", "", {
          type: "attachment", status: "private",
          extra: "<wp:attachment_url>https://old.test/wp-content/uploads/m1.png</wp:attachment_url>" + wxrMeta({ _wp_attached_file: "m1.png" }),
        }) +
        wxrItem(14, "PllBlkDE", "pll-blk-de", "<p>PLL_BLK_SECRET</p>", { type: "wp_block", lang: "de", group: "pll_blk" }) +
        wxrItem(15, "PllBlkEN", "pll-blk-en", "<p>PLL_BLK_SECRET_EN</p>", { type: "wp_block", status: "private", lang: "en", group: "pll_blk" }) +
        wxrItem(16, "PllFrmDE", "pll-frm-de", '[text* n] [submit "PLL_FRM_SECRET"]', { type: "wpcf7_contact_form", lang: "de", group: "pll_frm" }) +
        wxrItem(17, "PllFrmEN", "pll-frm-en", '[text* n] [submit "PLL_FRM_SECRET_EN"]', { type: "wpcf7_contact_form", status: "private", lang: "en", group: "pll_frm" }) +
        wxrItem(18, "PllHostDE", "pll-host-de", '<!-- wp:block {"ref":14} /-->\n[contact-form-7 id="16"]', { lang: "de" });

      // Items that start public and will be locked across Run 2 (full) & Run 3 (partial), then tested with Run 4 (older export)
      const pubV1 = (opts: { pagePriv?: boolean; cptPriv?: boolean; prodPriv?: boolean; varPriv?: boolean; mediaPriv?: boolean; blkPriv?: boolean; frmPriv?: boolean } = {}) =>
        wxrItem(20, "MxPage", "mx-page", "<p>MX_PAGE_BODY</p>", { status: opts.pagePriv ? "private" : "publish", lang: "en" }) +
        wxrItem(21, "MxCpt", "mx-cpt", "<p>MX_CPT_BODY</p>", { type: "mx_item", status: opts.cptPriv ? "private" : "publish", lang: "en" }) +
        wxrItem(22, "MxProd", "mx-prod", "<p>MX_PROD_BODY</p>", {
          type: "product", status: opts.prodPriv ? "private" : "publish",
          extra: '<category domain="product_visibility" nicename="exclude-from-catalog">exclude-from-catalog</category>' + wxrMeta({ _price: "20" }),
        }) +
        wxrItem(23, "MxVarProd", "mx-var-prod", "<p>MX_VAR_PROD</p>", { type: "product", extra: wxrMeta({ _price: "30" }) }) +
        wxrItem(24, "MxVarProd - L", "mx-var-l", "", {
          type: "product_variation", status: opts.varPriv ? "private" : "publish",
          extra: "<wp:post_parent>23</wp:post_parent>" + wxrMeta({ _price: "30", attribute_size: "L" }),
        }) +
        wxrItem(25, "MxMedia", "mx-media", "", {
          type: "attachment", status: opts.mediaPriv ? "private" : "inherit",
          extra: "<wp:attachment_url>https://old.test/wp-content/uploads/m2.png</wp:attachment_url>" + wxrMeta({ _wp_attached_file: "m2.png" }),
        }) +
        wxrItem(26, "MxThumbHost", "mx-thumb-host", "<p>MX_THUMB_HOST</p>", { lang: "en", extra: wxrMeta({ _thumbnail_id: "25" }) }) +
        wxrItem(27, "MxBlk", "mx-blk", "<p>MX_BLK_BODY</p>", { type: "wp_block", status: opts.blkPriv ? "private" : "publish" }) +
        wxrItem(28, "MxFrm", "mx-frm", '[text* a] [submit "MX_FRM_BTN"]', { type: "wpcf7_contact_form", status: opts.frmPriv ? "private" : "publish" }) +
        wxrItem(29, "MxEmbedHost", "mx-embed-host", '<!-- wp:block {"ref":27} /-->\n[contact-form-7 id="28"]', { lang: "en" });

      await importWxr(app, wxrDoc(initProtected + pubV1()), { uploadsDir: dir, lang: "en" });

      // First import: all initial protected items stay closed (including missed-schedule future + Polylang block/form!)
      assertEquals((await get("en/init-priv-page")).status, 401);
      assertEquals((await get("en/missed-future")).status, 401);
      assertEquals((await get(`api/cms/node/${await mapTarget("product", 12)}/html`)).status, 403);
      assertEquals(await mapTarget("media", 13), 0);
      const pllHost = await get("de/pll-host-de");
      assertEquals(pllHost.status, 200);
      assert(!pllHost.text.includes("PLL_BLK_SECRET"), "Polylang-mixed wp_block leaked via public translation");
      assert(!pllHost.text.includes("PLL_FRM_SECRET"), "Polylang-mixed CF7 form leaked via public translation");

      const prod22Id = await mapTarget("product", 22);
      const prod23Id = await mapTarget("product", 23);
      const file25Id = await mapTarget("media", 25);
      const file25Url = await (await app.dbFiles.file(file25Id)).url();
      const prod22Url = await (await (await cms(app).node(prod22Id)).page()).urlSeo("en");
      assertEquals((await get("en/mx-page")).status, 200);
      assertEquals((await get("en/mx-cpt")).status, 200);
      assertEquals((await get(prod22Url)).status, 200);
      assertEquals((await get(`api/cms/node/${prod23Id}/html`)).status, 200);
      assertEquals((await get(file25Url)).status, 200);

      // === 2. SECOND FULL IMPORT (lock page, deactivated CPT, product) ===
      await importDefinitions(app, [{
        key: "group_mx_cpt", title: "Cpt", active: false, post_type: "mx_item",
        location: [[{ param: "post_type", operator: "==", value: "mx_item" }]], fields: [],
      }]);
      await importWxr(app, wxrDoc(pubV1({ pagePriv: true, cptPriv: true, prodPriv: true })), { uploadsDir: dir, lang: "en" });

      assertEquals((await get("en/mx-page")).status, 401);
      assertEquals((await get("en/mx-cpt")).status, 401);
      assertEquals((await get(prod22Url)).status, 401);
      assertEquals((await get(`api/cms/node/${prod22Id}/html`)).status, 403);

      // === 3. PARTIAL EXPORT (lock variation, media, block, copy:form with ONLY those items) ===
      const partial =
        wxrItem(24, "MxVarProd - L", "mx-var-l", "", { type: "product_variation", status: "private", extra: "<wp:post_parent>23</wp:post_parent>" }) +
        wxrItem(25, "MxMedia", "mx-media", "", { type: "attachment", status: "private", extra: "<wp:attachment_url>https://old.test/wp-content/uploads/m2.png</wp:attachment_url>" }) +
        wxrItem(27, "MxBlk", "mx-blk", "<p>MX_BLK_BODY</p>", { type: "wp_block", status: "private" }) +
        wxrItem(28, "MxFrm", "mx-frm", '[text* a] [submit "MX_FRM_BTN"]', { type: "wpcf7_contact_form", status: "private" });
      await importWxr(app, wxrDoc(partial), { uploadsDir: dir, lang: "en" });

      assertEquals((await get(`api/cms/node/${prod23Id}/html`)).status, 403);
      assertEquals((await get(file25Url)).status, 403);
      assert(!(await get("en/mx-thumb-host")).text.includes("m2.png"));
      const hostAfterPartial = await get("en/mx-embed-host");
      assert(!hostAfterPartial.text.includes("MX_BLK_BODY"));
      assert(!hostAfterPartial.text.includes("MX_FRM_BTN"));

      // === 4. OLDER EXPORT (re-import v1 where everything is publish again + new page referencing locked media/block/form) ===
      const newPage = wxrItem(99, "MxNewRef", "mx-new-ref",
        '<!-- wp:block {"ref":27} /-->\n[contact-form-7 id="28"]\n[gallery ids="25"]',
        { lang: "en", extra: wxrMeta({ _thumbnail_id: "25" }) });
      await importWxr(app, wxrDoc(pubV1() + newPage), { uploadsDir: dir, lang: "en" });

      assertEquals((await get("en/mx-page")).status, 401);
      assertEquals((await get("en/mx-cpt")).status, 401);
      assertEquals((await get(prod22Url)).status, 401);
      assertEquals((await get(`api/cms/node/${prod23Id}/html`)).status, 403);
      assertEquals((await get(file25Url)).status, 403);
      const newRef = await get("en/mx-new-ref");
      assertEquals(newRef.status, 200);
      assert(!newRef.text.includes("MX_BLK_BODY"), "Older export reopened locked library block");
      assert(!newRef.text.includes("MX_FRM_BTN"), "Older export reopened locked CF7 form");
      assert(!newRef.text.includes("m2.png"), "Older export reopened locked media");
    } finally {
      await fs.remove(dir, { recursive: true });
    }
  }, ["cms.cont.section", "cms.cont.form", "cms.cont.form.fields"], ["cms.shop", "cms.cont.shop.category", "cms.cont.shop.product"]);

  // Also cover copy:* subtype for inlined wp_block (without cms.cont.wp.reusable) across first, partial, and older exports
  await withWpApp(["wp.import"], async (app) => {
    await app.settings.core.url("https://example.test/");
    const blkPub = wxrItem(70, "InlBlk", "inl-blk", "<p>INL_BLK_SECRET</p>", { type: "wp_block" });
    const blkPriv = wxrItem(70, "InlBlk", "inl-blk", "<p>INL_BLK_SECRET</p>", { type: "wp_block", status: "private" });
    const p1 = wxrItem(71, "InlHost1", "inl-host-1", '<!-- wp:block {"ref":70} /-->');
    const p2 = wxrItem(72, "InlHost2", "inl-host-2", '<!-- wp:block {"ref":70} /-->');
    await importWxr(app, wxrDoc(blkPub + p1));
    assertStringIncludes(await (await app.fetch(new Request("https://example.test/en/inl-host-1"))).text(), "INL_BLK_SECRET");
    await importWxr(app, wxrDoc(blkPriv));
    assertEquals((await app.fetch(new Request("https://example.test/en/inl-host-1"))).status, 401);
    await importWxr(app, wxrDoc(blkPub + p1 + p2));
    assertEquals((await app.fetch(new Request("https://example.test/en/inl-host-1"))).status, 401);
    assert(!(await (await app.fetch(new Request("https://example.test/en/inl-host-2"))).text()).includes("INL_BLK_SECRET"));
  }, ["cms.cont.section"]);
});

test("wp.import: the first 50 pages regain their links on retry without losing edits", async () => {
  await withWpApp(["wp.import", "cms.cont.wp.blog", "cms.cont.wp.acf"], async app => {
    const { db } = app;
    const group = { key: "group_card", title: "Card", location: [[{ param: "block", operator: "==", value: "acf/card" }]],
      fields: [{ key: "field_room", name: "room", type: "text", label: "Room" }] };
    await importDefinitions(app, group);
    const card = '<!-- wp:acf/card {"data":{"room":"West","_room":"field_room"}} /-->';
    const doc = wxrDoc(wxrItem(1, "Leaf", "leaf-0", card, { extra: wxrMeta({ _wp_old_slug: "first" }) }) +
      wxrItem(2, "News", "news", "") + wxrItem(3, "Note", "note", "Body", { type: "post" }) +
      wxrItem(90, "Link", "link", "", { type: "nav_menu_item", extra: wxrMeta({ _menu_item_type: "post_type", _menu_item_object_id: "1" }) }) +
      Array.from({ length: 48 }, (_, i) => wxrItem(i + 4, "Leaf", "leaf-" + (i + 1), "Original")).join(""));
    await db.exec`CREATE TEMP TRIGGER stop_batch BEFORE INSERT ON wp_import_map
      WHEN NEW.orig_id = 51 BEGIN SELECT RAISE(ABORT, 'stop batch'); END`;
    await assertRejects(() => importWxr(app, doc), Error, "stop batch");
    await db.exec`DROP TRIGGER stop_batch`;
    const id = Number(await db.one`SELECT target_id FROM wp_import_map WHERE kind = ${"page"} AND orig_id = 1`);
    const page = await cms(app).node(id);
    await page.title("en", "Revised");
    await page.set("visible", false);
    await page.urlSet("en", { url: "custom", custom: 1 });
    const result = await importWxr(app, doc);
    assertEquals([result.imported, result.pageIds.length], [1, 51]);
    assertEquals(Boolean((await cms(app).node(id)).vs.visible), false);
    const block = (await cms(app).nodeByModule("cms.cont.wp.acf"))!;
    assertEquals(await getPageFields(app, block.id, group.key), { room: "West" });
    const blog = (await cms(app).nodeByModule("cms.cont.wp.blog"))!;
    assertEquals((await blog.page()).id, result.pageIds[1]);
    assertEquals(Number((await cms(app).node(result.pageIds[2])).vs.basis), result.pageIds[1]);
    assertEquals([await page.title("en"), await page.urlSeo("en")], ["Revised", "custom"]);
    assertEquals(await db.col`SELECT redirect FROM page_redirect WHERE request IN ('leaf-0/', 'first/')`, [String(id), String(id)]);
  });
});

test("wp.import: a repeat preserves edited fields, text, navigation, password and hint", async () => {
  await withWpApp(["wp.import", "wp.acf"], async app => {
    const group = { key: "group_location", title: "Location", fields: [{ key: "field_room", name: "room", type: "text", label: "Room" }] };
    await importDefinitions(app, group);
    const doc = wxrDoc(wxrItem(1, "Hours", "hours", "Original", { extra: wxrMeta({ room: "West", _room: "field_room" }) }) +
      wxrItem(2, "Members", "members", "Private", { password: crypto.randomUUID() }) +
      wxrItem(3, "Link", "link", "", { type: "nav_menu_item", extra: wxrMeta({ _menu_item_type: "post_type", _menu_item_object_id: "1" }) }));
    const { pageIds: [id, members] } = await importWxr(app, doc);
    const page = await cms(app).node(id);
    const [section] = await (await page.cont("main")).conts();
    const text = await section.cont("main");
    await text.text("main", "en", "Edited");
    await page.set({ visible: false, sort: 33 });
    await setPageFields(app, id, group.key, { room: "East" });
    await setPagePassword(app, members, crypto.randomUUID(), "Revised");
    const password = () => app.db.row`SELECT password_hash, hint FROM wp_page_password WHERE page_id = ${members}`;
    const edited = await password();
    await importWxr(app, doc);
    assertEquals(await (await text.text("main", "en")).get(), "Edited");
    assertEquals(await getPageFields(app, id, group.key), { room: "East" });
    assertEquals(await app.db.row`SELECT visible, sort FROM page WHERE id = ${id}`, { visible: 0, sort: 33 });
    assertEquals(await password(), edited);
    const extra = wxrItem(4, "Extra", "extra", "Added") +
      wxrItem(5, "More", "more", "", { type: "nav_menu_item", extra: wxrMeta({ _menu_item_type: "post_type", _menu_item_object_id: "4" }) });
    await importWxr(app, doc.replace("</channel>", extra + "</channel>"));
    assertEquals(await app.db.one`SELECT sort FROM page WHERE id = ${id}`, 33);
    await setPagePassword(app, members, "");
    await importWxr(app, doc);
    assert(!await password());
  });
});

test("wp.import: current links supersede only unchanged former slugs from this site", async () => {
  await withWpApp(["wp.import", "wp.redirects"], async app => {
    const { db } = app;
    const local = await (await cms(app).node(1)).createChild({ access: 1 });
    await local.urlSet("en", { url: "local/", custom: 1 });
    for (const request of ["en/new", "en/menu"]) await db.table("page_redirect").insert({ request, redirect: String(local.id) });
    const aliases = ["local", "claimed", "edited", "deleted"].map(slug => wxrMeta({ _wp_old_slug: slug })).join("");
    const first = wxrItem(1, "New", "new", "New", { extra: aliases });
    const { warnings, pageIds: [id] } = await importWxr(app, wxrDoc(first));
    for (const path of ["en/new", "local/"]) assert(warnings.some(w => w.includes(path)));
    assert(await (await cms(app).node(id)).urlSeo("en") !== "en/new");
    await db.table("page_redirect").update("edited/", { redirect: String(local.id) });
    await db.table("page_redirect").delete("deleted/");
    const menu = wxrItem(4, "Menu", "menu", "Fourth").replace("<wp:post_name>menu</wp:post_name>", "") +
      wxrItem(5, "More", "more", "", { type: "nav_menu_item", extra: wxrMeta({ _menu_item_type: "post_type", _menu_item_object_id: "4" }) });
    const next = wxrDoc(first + wxrItem(2, "Claimed", "claimed", "Second") + wxrItem(3, "Edited", "edited", "Third") + menu);
    const result = await importWxr(app, next);
    const target = (path: string) => db.one`SELECT redirect FROM page_redirect WHERE request = ${path}`;
    assertEquals(await target("claimed/"), String(result.pageIds[1]));
    assertEquals(await target("edited/"), String(local.id));
    assertEquals(await target("deleted/"), undefined);
    assertEquals(await target("en/new"), String(local.id));
    assertEquals(await db.one`SELECT page_id FROM page_url WHERE url = ${"en/menu"}`, undefined);
    for (const path of ["edited/", "deleted/", "en/menu"]) assert(result.warnings.some(w => w.includes(path)));
  });
});

const BLOG_MODS = ["wp.import", "cms.cont.wp.blog", "cms.layout.wp.1", "wp.redirects"];
const BLOG_OPTIONS = {
  siteUrl: "https://old.test/", replaceSite: true, layout: "cms.layout.wp.1",
  fetchDesign: async () => ({ blogHome: true, menuLinks: new Set(["https://old.test/category/notes/", "https://old.test/page/2/"]) }),
};
const blogPosts = (length: number) => Array.from({ length }, (_, i) => wxrItem(i + 1, "Post " + i, "post-" + i, "Body", {
  type: "post", extra: '<category domain="category" nicename="notes">Notes</category>' + (i ? "" : wxrMeta({ _wp_old_slug: "former" })),
})).join("");

for (const stage of ["posts", "links"]) test("wp.import: resume blog before " + stage + ", rename it and add a third page", async () => {
  await withWpApp(BLOG_MODS, async app => {
    const { db } = app;
    const cm = cms(app);
    await app.settings.core.url("https://example.test/");
    const old = await (await cm.node(1)).createChild({ access: 1 });
    await old.title("en", "Local");
    for (const request of ["", "local/", "en/site"]) await db.table("page_redirect").insert({ request, redirect: String(old.id) });
    const load = (count: number) => importWxr(app, wxrDoc(blogPosts(count)
      .replace("<wp:post_name>post-1</wp:post_name>", "").replace("/post-1/</link>", "/en/post-1</link>")), BLOG_OPTIONS);
    if (stage === "posts") await db.exec`CREATE TEMP TRIGGER stop_blog BEFORE UPDATE OF basis ON page
      WHEN OLD.id IN (SELECT target_id FROM wp_import_map WHERE kind = 'page') BEGIN SELECT RAISE(ABORT, 'stop blog'); END`;
    else await db.exec`CREATE TEMP TRIGGER stop_blog BEFORE INSERT ON page_redirect
      WHEN NEW.request = 'category/notes/' BEGIN SELECT RAISE(ABORT, 'stop blog'); END`;
    await assertRejects(() => load(11), Error, "stop blog");
    await db.exec`DROP TRIGGER stop_blog`;
    const blog = await (await cm.nodeByModule("cms.cont.wp.blog"))!.page();
    const target = (path: string) => db.one`SELECT redirect FROM page_redirect WHERE request = ${path}`;
    const result = await load(11);
    assertEquals(result.imported, 0);
    assertEquals(await target(""), String(blog.id));
    assertEquals(await target("former/"), String(result.pageIds[0]));
    assertEquals(await target("en/post-1"), String(result.pageIds[1]));
    assertEquals(await target("page/2/"), "/" + await blog.urlSeo("en") + "?wp_blog_page=2");
    assertEquals(await target("category/notes/"), "/" + await blog.urlSeo("en") + "?wp_cat=notes");
    assertEquals(await db.one`SELECT count(*) FROM page WHERE basis = ${blog.id} AND type = 'p'`, 11);
    await db.table("page_redirect").update("category/notes/", { redirect: String(old.id) });
    await blog.title("en", "Diary");
    const repeat = await load(11);
    assert(repeat.warnings.some(w => w.includes("category/notes/")));
    assertEquals(await target("page/2/"), "/en/diary?wp_blog_page=2");
    assertEquals(await target("category/notes/page/2/"), "/en/diary?wp_cat=notes&wp_blog_page=2");
    assertEquals((await load(21)).imported, 10);
    assertEquals(await target("page/3/"), "/en/diary?wp_blog_page=3");
    assertEquals(await target("category/notes/page/3/"), "/en/diary?wp_cat=notes&wp_blog_page=3");
    assertEquals(await db.one`SELECT count(*) FROM page WHERE module = 'cms.cont.wp.blog'`, 1);
    for (const path of ["local/", "en/site", "category/notes/"]) assertEquals(await target(path), String(old.id));
  });
});

test("wp.import: retry after an unavailable home page fills the blog before switching", async () => {
  await withWpApp(BLOG_MODS, async app => {
    const doc = wxrDoc(blogPosts(11));
    const first = await importWxr(app, doc, { ...BLOG_OPTIONS, fetchDesign: async () => { throw Error("Offline"); } });
    assertEquals(first.imported, 11);
    assertEquals((await importWxr(app, doc, BLOG_OPTIONS)).imported, 0);
    const home = await (await cms(app).nodeByModule("cms.cont.wp.blog"))!.page();
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = ''`, String(home.id));
    assertEquals(await app.db.one`SELECT count(*) FROM page WHERE basis = ${home.id} AND type = 'p'`, 11);
  });
});

test("wp.import: a post in a submenu still appears on the second blog page", async () => {
  await withWpApp(BLOG_MODS, async app => {
    await app.settings.core.url("https://example.test/");
    const menu = (id: number, page: string, parent: string) => wxrItem(id, "Menu", "menu", "", {
      type: "nav_menu_item", extra: wxrMeta({ _menu_item_type: "post_type", _menu_item_object_id: page, _menu_item_menu_item_parent: parent }),
    });
    const doc = wxrDoc(blogPosts(11) + wxrItem(12, "Highlights", "highlights", "Intro") + menu(13, "12", "0") + menu(14, "1", "13"));
    const { pageIds } = await importWxr(app, doc, BLOG_OPTIONS);
    assertEquals(Number((await cms(app).node(pageIds[0])).vs.basis), pageIds[11]);
    const target = await app.db.one`SELECT redirect FROM page_redirect WHERE request = 'category/notes/page/2/'`;
    const body = await (await app.fetch(new Request("https://example.test" + target))).text();
    assertEquals(body.match(/<article class="wp-blog-post/g)?.length, 1);
    assertStringIncludes(body.match(/<article class="wp-blog-post[\s\S]*?<\/article>/)?.[0] ?? "", "Post 0");
    await importWxr(app, doc, BLOG_OPTIONS);
    cms(app).clearCache();
    const repeat = await (await app.fetch(new Request("https://example.test" + target))).text();
    assertEquals(repeat.match(/<article class="wp-blog-post/g)?.length, 1);
  });
});

test("wp.import: a plain repeat follows a renamed blog without fetching the old home page", async () => {
  await withWpApp(BLOG_MODS, async app => {
    const doc = wxrDoc(blogPosts(11));
    await importWxr(app, doc, BLOG_OPTIONS);
    const home = await (await cms(app).nodeByModule("cms.cont.wp.blog"))!.page();
    await home.title("en", "Diary");
    await importWxr(app, doc);
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = 'category/notes/page/2/'`,
      "/en/diary?wp_cat=notes&wp_blog_page=2");
    await home.title("en", "Notes");
    await importWxr(app, doc, { parentPageId: home.id });
    assertEquals(await app.db.one`SELECT redirect FROM page_redirect WHERE request = 'page/2/'`, "/en/notes?wp_blog_page=2");
  });
});

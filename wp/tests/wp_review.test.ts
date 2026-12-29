import { test } from "node:test";
import { App, fs, getCtx, runAs } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cleanGutenbergHtml, processShortcodes, scanHtml, stripShortcodes } from "../wp.import/html.ts";
import { classicHtml, importWxr } from "../wp.import/mod.ts";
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

async function withWpApp(wpMods: string[], fn: (app: App) => Promise<void>): Promise<void> {
  const dir = await fs.tempDir({ prefix: "qino-wp-review-" });
  const app = new App({ dir, db: "sqlite::memory:" });
  app.stores.add(new URL("../../module/store.json", import.meta.url));
  const wpStore = app.stores.add(new URL("../store.json", import.meta.url));
  for (const m of CORE_MODS) app.modules.add(new URL(`../../module/${m}/plugin.ts`, import.meta.url));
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
    assertEquals((await page.title("de")).string(), "Deutsch");
    assertEquals((await page.title("en")).string(), "English");
  });
});

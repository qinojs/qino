import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

test("cms.seo sets the tags for shared links from the page's values", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.seo").add("cms.layout.standard.2");
  await app.init();
  try {
    const page = await (await cms(app).node(1)).createChild({ access: 1, searchable: true });
    await page.title("en", "About us");
    await page.text("_description", "en", "Who we are & what we do");
    const url = "https://qino.test/" + await page.urlSeo("en");
    const get = async () => (await app.fetch(new Request(url))).text();

    const plain = await get();
    assertStringIncludes(plain, '<meta property="og:title" content="About us">');
    assertStringIncludes(plain, '<meta property="og:description" content="Who we are &amp; what we do">');
    assertStringIncludes(plain, '<meta name="twitter:card" content="summary">');
    assert(!plain.includes("og:image"));

    // the page's image, until it gets its own for sharing
    const main = await app.dbFiles.add(new File([new Uint8Array([137, 80, 78, 71])], "main.png", { type: "image/png" }));
    await page.addFile(main, "image");
    assertStringIncludes(await get(), `<meta property="og:image" content="https://qino.test/dbFile/${main.id}/`);

    await page.text("_share_title", "en", "Meet the team");
    const file = await app.dbFiles.add(new File([new Uint8Array([137, 80, 78, 71])], "team.png", { type: "image/png" }));
    await page.addFile(file, "share");
    const shared = await get();
    assertStringIncludes(shared, '<meta property="og:title" content="Meet the team">');
    assertStringIncludes(shared, `<meta property="og:image" content="https://qino.test/dbFile/${file.id}/`);
    assertStringIncludes(shared, "/w-1200/h-630/hpos-50/vpos-50/fmt-jpg/team.png");

    // SVGs (logos) are fitted and rasterized: the platforms reject SVG
    const logo = await app.dbFiles.add(new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "logo.svg", { type: "image/svg+xml" }));
    await page.addFile(logo, "share");
    assertStringIncludes(await get(), `/dbFile/${logo.id}/`);
    assertStringIncludes(await get(), "/w-1200/h-630/max/fmt-png/logo.svg");
    assertStringIncludes(shared, '<meta name="twitter:card" content="summary_large_image">');

    // canonical link is always emitted for public pages
    assertStringIncludes(plain, `<link rel=canonical href="${url}">`);

    // multi-language emits hreflang alternates + x-default
    app.languages.setLangs(["en", "de"]);
    await page.title("de", "Über uns");
    const multi = await get();
    const deUrl = "https://qino.test/" + await page.urlSeo("de");
    assertStringIncludes(multi, `<link rel=alternate hreflang="en" href="${url}">`);
    assertStringIncludes(multi, `<link rel=alternate hreflang="de" href="${deUrl}">`);
    assertStringIncludes(multi, `<link rel=alternate hreflang=x-default href="${url}">`);
    assertEquals(multi.split("rel=canonical").length, 2);
    assertEquals(multi.split("<link rel=alternate hreflang=").length, 4); // en, de and x-default, once each

    // non-searchable page is marked noindex and has no canonical/hreflang tags
    const hidden = await (await cms(app).node(1)).createChild({ access: 1, searchable: false });
    await hidden.title("en", "Hidden page");
    const hiddenHtml = await (await app.fetch(new Request("https://qino.test/" + await hidden.urlSeo("en")))).text();
    assertStringIncludes(hiddenHtml, '<meta name="robots" content="noindex');
    assert(!hiddenHtml.includes("rel=canonical"));
    assert(!hiddenHtml.includes("<link rel=alternate hreflang="));
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

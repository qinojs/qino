import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

test("cms.seo adds public, searchable pages to the sitemap and llms.txt", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.seo");
  await app.init();
  app.languages.setLangs(["en", "de"]);
  try {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, searchable: true });
    await page.title("en", "About");
    const hidden = await root.createChild({ access: 0, searchable: true });
    await hidden.createChild({ access: 1, searchable: true });
    await root.createChild({ access: 1, searchable: false });
    const file = await app.dbFiles.add(new File([new Uint8Array([137, 80, 78, 71])], "main.png", { type: "image/png" }));
    await page.addFile(file, "image");
    const logId = await app.db.table("log").insert({ time: 1726560000 });
    await app.db.table("node_changed").insert({ log_id: logId, node_id: page.id, page_id: page.id, data: "{}" });

    const xml = await (await app.fetch(new Request("https://qino.test/site/sitemap.xml"))).text();
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    const en = "https://qino.test/site/" + await page.urlSeo("en");
    const de = "https://qino.test/site/" + await page.urlSeo("de");
    assertEquals(locs, [en, de]);
    assertStringIncludes(xml, `<xhtml:link rel="alternate" hreflang="de" href="${de}"/>`);
    assertStringIncludes(xml, `<loc>${en}</loc><lastmod>2024-09-17T08:00:00.000Z</lastmod><image:image><image:loc>https://qino.test/site/dbFile/${file.id}/`);

    // llms.txt lists the same pages as Markdown links
    await app.settings.seo.llms("# Site");
    const llms = await (await app.fetch(new Request("https://qino.test/site/llms.txt"))).text();
    assertStringIncludes(llms, `## Pages\n- [About](${en})`);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.seo lists a content with its own address under its page only", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir, appUrl: "/site/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.seo").add("cms.cont.event.category");
  await app.init();
  app.languages.setLangs(["en"]);
  try {
    const root = await cms(app).node(1);
    const entry = async (page: Awaited<ReturnType<typeof root.createChild>>) => {
      const list = await page.createChild({ type: "c", module: "cms.cont.event.category" });
      return list.createChild({ type: "c", module: "cms.cont.text" });
    };
    const top = await root.createChild({ access: 1, searchable: true });
    const shown = await entry(await top.createChild({ access: 1, searchable: true }));
    await entry(await top.createChild({ access: 1, searchable: false }));

    const xml = await (await app.fetch(new Request("https://qino.test/site/sitemap.xml"))).text();
    const locs = [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]);
    const url = async (node: typeof top) => "https://qino.test/site/" + await node.urlSeo("en");
    assertEquals(locs.sort(), [await url(top), await url(await shown.page()), await url(shown)].sort());
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

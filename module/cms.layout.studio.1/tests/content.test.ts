import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";

import { setReader } from "../mod.ts";
import { cms as layout } from "../plugin.ts";
import { addressIn, scan, visit } from "../lib/visit.ts";

const NAME = "cms.layout.studio.1";
const HOME = `<html><head><title>Hof Tobel</title><meta name=description content="Käse &amp; Kurse"><script>var no = "nothing"</script></head>
  <body><a href="/"><img src="/img/Logo.png" alt=""></a><nav><a href="/kurse">Kurse</a> <a href="kurse/">Kurse</a> <a href="/impressum.html">Impressum</a>
  <a href="/preise.pdf">Preise</a><a href="https://other.test/x">Other</a><a href="mailto:a@b.ch">Mail</a></nav><p>Wir machen <b>Käse</b>.</p></body></html>`;

test("studio: an address is found in a wish, a mail address or a missing space is none", () => {
  const cases: [string, string | undefined][] = [
    ["www.hof-tobel.ch", "https://www.hof-tobel.ch/"], ["Bisher: http://hof.ch/de/?a=1, aber heller", "http://hof.ch/de/?a=1,"],
    ["Siehe müller.ch.", "https://xn--mller-kva.ch/"], ["info@hof.ch", undefined], ["Ein Hof.Wir machen Käse", undefined], ["z.B. dunkel", undefined], ["Ein Hof", undefined],
  ];
  for (const [text, url] of cases) assertEquals([text, addressIn(text)], [text, url]);
});

test("studio: a page tells its title, lines, links and logo, no scripts", () => {
  const { title, description, lines, links, logo } = scan(HOME, "https://hof.test/");
  assertEquals([title, description, logo], ["Hof Tobel", "Käse & Kurse", "https://hof.test/img/Logo.png"]);
  assertEquals([lines.includes("Wir machen Käse."), lines.join().includes("nothing"), links[1]], [true, false, "https://hof.test/kurse"]);
});

test("studio: a website is read with the first pages below, each once, in its charset", async () => {
  const app = {} as App, asked: string[] = [];
  setReader(app, (url) => {
    asked.push(new URL(url).pathname);
    if (url.endsWith("/kurse")) return Promise.resolve(new Response(Uint8Array.from("<meta charset=iso-8859-1><p>Kurse f\xfcr alle</p><p>Wir machen <b>K\xe4se</b>.</p>", (c) => c.charCodeAt(0)), { headers: { "content-type": "text/html" } }));
    if (url.endsWith(".png")) return Promise.resolve(new Response("x", { headers: { "content-type": "image/png" } }));
    return Promise.resolve(url === "https://hof.test/" ? new Response(HOME, { headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("", { status: 404 }));
  });
  const { about, logo } = await visit(app, "https://hof.test/");
  assertEquals([asked.sort(), logo], [["/", "/img/Logo.png", "/kurse"], "data:image/png;base64,eA=="]);
  assertStringIncludes(about, "Kurse für alle");
  assertEquals(about.split("Wir machen Käse.").length, 2);
  await assertRejects(() => visit(app, "https://hof.test/gone"));
});

test("studio: a model writes the texts of the page; stored are only those of the page, on save, and the others are translated", async () => {
  const dir = await fs.tempDir() + "/", app = new App({ db: "sqlite::memory:", dir }), org = globalThis.fetch;
  for (const module of [NAME, "ai"]) app.stores.add(import.meta.resolve("../../store.json")).add(module);
  await app.init();
  await app.settings.core.langs("en,de");
  const cm = cms(app), ctx = await testContext({ app }), root = await cm.node(1);
  await root.createChild({ id: 5, module: NAME, visible: false });
  const make = async (html: string) => {
    const page = await root.createChild({ module: NAME }), cont = await page.createCont({ module: "cms.cont.text" });
    await cont.text("main", "en", html);
    await cont.changeUser(1, 2);
    return { page, cont, id: (await cont.text("main")).id };
  };
  const page5 = await cm.layoutPage(NAME), access = page5.access;
  try {
    const { page, cont, id } = await make("<h2>About us</h2>"), other = await make("<p>Other page</p>");
    cont.access = other.cont.access = () => Promise.resolve(2);
    page5.access = () => Promise.resolve(2);
    cmsCtx(ctx).mainNode = page;
    const api = (vars: Record<string, unknown>) => requestStorage.run(ctx, () => layout.node.api(page, vars)) as Promise<{ texts: Record<string, string> }>;
    const model_id = await app.db.table("ai_model").insert({ name: "m" });
    const provider_id = await app.db.table("ai_provider").insert({ name: "p", type: "openrouter", endpoint: "http://model.test" });
    await app.db.table("ai_model_provider").insert({ model_id, provider_id });
    for (const capability of ["structured", "text"]) await app.db.table("ai_model_capability").insert({ model_id, capability });
    let asked = "";
    globalThis.fetch = (_url, init) => {
      asked = String(init!.body);
      const content = asked.includes("json_schema")
        ? JSON.stringify({ texts: [{ id, html: "<h2 onclick=x()>The farm</h2><script>x()</script>" }, { id: other.id, html: "no" }] }) : "<h2>Der Hof</h2>";
      return Promise.resolve(Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] }));
    };
    const { texts } = await api({ do: "write", wish: "A farm", about: "Cheese" });
    assertEquals(texts, { [id]: "<h2>The farm</h2>" }); // clean, and nothing of another page
    assertEquals([asked.includes("About us"), asked.includes("Cheese"), asked.includes("Other page")], [true, true, false]);
    assertEquals(await (await cont.text("main", "en")).get(), "<h2>About us</h2>"); // not stored yet

    await api({ do: "save", design: {}, texts: { ...texts, [other.id]: "no" } });
    assertEquals([await (await cont.text("main", "en")).get(), await (await other.cont.text("main", "en")).get()], ["<h2>The farm</h2>", "<p>Other page</p>"]);
    for (let i = 0; i < 50 && !await (await cont.text("main", "de")).get(); i++) await new Promise((done) => setTimeout(done, 20));
    assertStringIncludes(await (await cont.text("main", "de")).get(), "Der Hof");

    await api({ do: "save", texts: { [id]: '<h2 style="position:fixed">New</h2><a href="https://evil.test">go</a>' } });
    assertEquals(await (await cont.text("main", "en")).get(), "<h2>The farm</h2>");
    cont.access = () => Promise.resolve(1);
    assertEquals((await api({ do: "write", wish: "A farm" })).texts, {}); // may not write it
    page5.access = () => Promise.resolve(1);
    assertEquals(await api({ do: "visit", wish: "www.example.com" }), undefined);
  } finally {
    globalThis.fetch = org;
    page5.access = access;
    await new Promise((done) => setTimeout(done, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { assertEquals, assertStringIncludes, assertThrows, testContext } from "@qino/qino/tests";

import { readCss, readForm } from "../lib/compose.ts";
import { editable, filterCss } from "../lib/css.ts";
import { cms as layout } from "../plugin.ts";
import { design, GROUPS, isChoice, LAYERS, OPTIONS, variables } from "../pub/design.js";
import fonts from "../pub/fonts.json" with { type: "json" };

const NAME = "cms.layout.studio.2";

test("studio.2: only what can be set counts, numbers stay in their range", () => {
  const got = design({ nav: "side", radius: 99, width: "60", gap: "", text: "x\";}", title: "toString", extra: 1 }, fonts);
  assertEquals([got.nav, got.radius, got.width, got.gap, got.text, got.title, "extra" in got], ["side", 2, 60, 1, "", "", false]);
});

test("studio.2: every option has its place in the bar, every group its layer", () => {
  assertEquals(Object.values(GROUPS).flat().sort(), Object.keys(OPTIONS).filter((key) => key !== "ink").sort());
  assertEquals(Object.values(LAYERS).flat().sort(), Object.keys(GROUPS).sort());
});

test("studio.2: numbers and fonts become variables", () => {
  const vars = Object.fromEntries(variables(design({ radius: 1, title: "Source Serif 4" }, fonts), fonts));
  assertEquals([vars["--set-radius"], vars["--font-title"], vars["--font-text"]], ["1rem", `"Source Serif 4 Variable", serif`, "initial"]);
});

test("studio.2: the base is values without CSS, the style CSS without values", () => {
  const { form, colors, idea, ...more } = readForm('Idea: Night\n```json\n{"primaryColor":"#AA0000","accentColor":"red","nav":"side","shadow":7,"text":"Barcode"}\n```\n```css\nth { color: red }\n```');
  assertEquals([colors, form.nav, form.shadow, form.text, idea, more], [{ primaryColor: "#aa0000" }, "side", 1, "", "Night", {}]);
  assertThrows(() => readForm("Idea: nothing else"));
  const css = readCss("```css\nh2, th { color: red } .u2-card { background: blue } blockquote { margin: 0; td { color: green } } header .-brand { gap: 0 }\n```");
  assertEquals([/h2 \{/.test(css), css.includes(".-brand"), /th|card|td/.test(css.split("header .-brand")[0].split("{\n").slice(1).join())], [true, true, false]); // elements stay plain
});

test("studio.2: a design has short selectors, no single sections, no words and no settings", () => {
  const css = filterCss(`#container.studio header { color: red } [qcms-id="119"] { color: blue } h2::before { content: "Open today" }
    h3::before { content: "→" } footer { --set-width: 1px; --gap: 2rem }`);
  assertStringIncludes(css, ":scope header");
  assertStringIncludes(css, "→");
  assertStringIncludes(css, "--gap");
  assertEquals(["119", "Open", "--set-width"].filter((text) => css.includes(text)), []);
  assertEquals(filterCss(editable(css)), css); // editing and saving changes nothing
  assertThrows(() => filterCss("th {"));
});

test("studio.2: the page shows what is stored", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ dir, db: "sqlite::memory:" });
  app.stores.add(import.meta.resolve("../../store.json")).add(NAME);
  await app.init();
  try {
    const cm = cms(app), ctx = await testContext({ app }), root = await cm.node(1);
    await root.createChild({ id: 5, module: NAME, visible: false }); // the system page the layout page hangs below
    const page = await root.createChild({ module: NAME });
    cmsCtx(ctx).mainNode = page;
    await requestStorage.run(ctx, async () => {
      await (await page.cms.layoutPage(NAME)).settings.design(design({ nav: "center", card: "tint" }, fonts));
      const html = String(await layout.node.render(page, { ctx }));
      for (const key of Object.keys(OPTIONS).filter(isChoice)) assertStringIncludes(html, `data-${key}="`);
      assertEquals([html.includes('data-nav="center"'), html.includes('data-card="tint"'), html.includes("{{")], [true, true, false]);
      assertStringIncludes([...ctx.res.html.inlineStyles].join(), "--set-width:72rem");
    });
  } finally {
    await new Promise((done) => setTimeout(done, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

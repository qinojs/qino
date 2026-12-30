import { test } from "node:test";
import { App, fs, getCtx, requestStorage } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { file } from "@qino/qino/identity";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows, testContext } from "@qino/qino/tests";

import { compose } from "../lib/compose.ts";
import { editable, filterCss, pageCss } from "../lib/css.ts";
import { site } from "../lib/site.ts";
import { designFor } from "../mod.ts";
import { cms as layout } from "../plugin.ts";
import { alike, dominant, isDark, palettes, toHex, toOklch } from "../pub/colors.js";
import { CHOICES, design, fontVars, PAIRS, sheets } from "../pub/design.js";
import fonts from "../pub/fonts.json" with { type: "json" };

const NAME = "cms.layout.studio.1";
const SVG = "data:image/svg+xml;base64," + btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="red"/></svg>`);

/** A picture of so many pixels per color. */
const picture = (...parts: [string, number, number?][]) => parts.flatMap(([hex, count, alpha = 255]) =>
  Array.from({ length: count }, () => [...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), alpha]).flat());
const near = (a: string, b: string) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) < 4);
const lightness = (hex: string) => toOklch(hex)[0];

test("studio: colors go to oklch and back", () => {
  for (const hex of ["#2f5d50", "#ffffff", "#000000", "#c2452d", "#ffe600"]) assertEquals([hex, near(toHex(...toOklch(hex) as [number, number, number]), hex)], [hex, true]);
  assertEquals(/^#[\da-f]{6}$/.test(toHex(.9, .4, 30)), true); // more than a screen can show
});

test("studio: a logo gives its two colors, without paper, ink and transparent pixels", () => {
  const [first, second, ...more] = dominant(picture(["#ffffff", 900], ["#c2452d", 60], ["#1d4e89", 40], ["#111111", 30], ["#00ff00", 500, 0]));
  assertEquals([near(first, "#c2452d"), near(second, "#1d4e89"), more], [true, true, []]);
  assertEquals(dominant(picture(["#c2452d", 50], ["#c94b30", 30])).length, 1);
  assertEquals(near(dominant(picture(["#ffffff", 90], ["#222222", 10]))[0], "#222222"), true);
  assertEquals(dominant(picture(["#ffffff", 90])), []);
});

test("studio: palettes are valid colors on light paper", () => {
  for (const main of ["#2f5d50", "#ffe600", "#111111", "#ffffff"]) for (const [name, p] of Object.entries(palettes(main))) {
    for (const color of [p.primaryColor, p.accentColor, p.backgroundColor]) assertEquals([name, color, /^#[\da-f]{6}$/.test(color)], [name, color, true]);
    assertEquals([name, lightness(p.backgroundColor) > .9], [name, true]);
  }
});

test("studio: a dark logo is told from a light one, and a color read twice is the same", () => {
  assertEquals([isDark(picture(["#111111", 50], ["#ffffff", 40])), isDark(picture(["#ffffff", 90], ["#111111", 5], ["#000000", 500, 0]))], [true, false]);
  assertEquals([alike("#c2452d", "#c4472b"), alike("#c2452d", "#c2652d")], [true, false]);
});

test("studio: only known choices and fonts count", () => {
  assertEquals(design({ nav: "side", text: "x\";}", heading: "toString", extra: 1 }, fonts), { ...design(null, fonts), nav: "side" });
  assertEquals(design(null, fonts).nav, CHOICES.nav[0]);
  for (const font of Object.values(PAIRS).flat()) assertEquals([font, !font || Object.hasOwn(fonts, font)], [font, true]);
});

test("studio: fonts become variables and stylesheets", () => {
  assertEquals(fontVars(design({ heading: "Source Serif 4", text: "ABeeZee" }, fonts), fonts),
    [["--studio-ui-font", "initial"], ["--font-text", `"ABeeZee", sans-serif`], ["--font-heading", `"Source Serif 4 Variable", serif`]]);
  assertEquals(fontVars(design(null, fonts), fonts).map(([, value]) => value), ["initial", "initial", "initial"]);
  assertEquals(fontVars(design({ text: "Libre Barcode 39" }, fonts), fonts)[0], ["--studio-ui-font", "system-ui"]);
  assertEquals(sheets("Source Serif 4", "rv"), ["https://cdn.jsdelivr.net/npm/@fontsource-variable/source-serif-4@5/index.css"]);
  assertEquals(sheets("Open Sans", "sb").map((url) => url.split("/").pop()), ["400.css", "700.css"]);
});

async function fixture(...modules: string[]) {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add(NAME);
  for (const module of modules) app.stores.add(import.meta.resolve("../../store.json")).add(module);
  await app.init();
  const cm = cms(app), ctx = await testContext({ app });
  const root = await cm.node(1);
  await root.createChild({ id: 5, module: NAME, visible: false }); // the system page the layout page hangs below
  const page = await root.createChild({ module: NAME });
  await page.title("en", "Example & more");
  cmsCtx(ctx).mainNode = page;
  const run = <T>(fn: () => Promise<T>) => requestStorage.run(ctx, fn);
  const close = async () => {
    await new Promise((done) => setTimeout(done, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  };
  return { app, cm, ctx, page, run, close, render: () => run(async () => String(await layout.node.render(page, { ctx }))) };
}

test("studio: every choice is an attribute, the labels are translated, a new page has its title", async () => {
  const f = await fixture();
  try {
    const out = await f.render();
    for (const [key, [first]] of Object.entries(CHOICES)) assertStringIncludes(out, `data-${key}="${first}"`);
    assertStringIncludes(out, "<h1>Example &amp; more</h1>");
    assertStringIncludes(out, "Skip to content");
    assertEquals([...f.ctx.res.html.styles].some((s) => s.includes("fontsource")), false);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes("--back-")), false);
    await (await f.cm.layoutPage(NAME)).settings.design({ back: "waves glow", nav: "side", heading: "Playfair Display", text: "Inter" });
    assertStringIncludes(await f.render(), `data-nav="side"`);
    assertEquals([...f.ctx.res.html.styles].filter((s) => s.includes("fontsource")).length, 2);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes(`--font-heading:"Playfair Display Variable", serif`)), true);
  } finally { await f.close(); }
});

test("studio: the bar takes wishes only where a model is, and one that fails is no error", async () => {
  const f = await fixture("ai"), { app, page } = f;
  const api = (vars: Record<string, unknown>) => f.run(() => layout.node.api(page, vars));
  const page5 = await f.cm.layoutPage(NAME), access = page5.access, log = console.error;
  try {
    page5.access = () => Promise.resolve(2);
    const ai = async () => (await api({ do: "get" }) as { ai: boolean }).ai;
    assertEquals(await ai(), false); // the module alone is no model
    const model_id = await app.db.table("ai_model").insert({ name: "m" }), provider_id = await app.db.table("ai_provider").insert({ name: "p", endpoint: "http://127.0.0.1:1" });
    await app.db.table("ai_model_provider").insert({ model_id, provider_id });
    await app.db.table("ai_model_capability").insert({ model_id, capability: "text" });
    assertEquals(await ai(), true);
    console.error = () => {};
    assertEquals(await api({ do: "suggest", wish: "dark" }), {});
    assertEquals(await api({ do: "suggest", wish: " " }), undefined);
  } finally { console.error = log; page5.access = access; await f.close(); }
});

test("studio: only ADMIN opens the files, the template may hold scripts; who designs has the checked CSS in the bar", async () => {
  const f = await fixture("fileEditor");
  const page5 = await f.cm.layoutPage(NAME), access = page5.access;
  const keys = async (level: number) => {
    page5.access = () => Promise.resolve(level);
    const state = await f.run(() => {
      const ctx = getCtx() as unknown as { app: Record<string, unknown>; sess: unknown };
      ctx.app.assertAllowedPath = () => {}; // testContext copies the app's fields, not its methods
      ctx.sess = { data: { core: { grantKey: () => "test-key" } } }; // the links are signed for the session
      return layout.node.api(f.page, { do: "get" });
    }) as { files: { key: string }[] };
    return state.files.map((file) => file.key);
  };
  try {
    assertEquals([await keys(2), await keys(3)], [[], ["template.html", "main.css"]]);
    page5.access = () => Promise.resolve(2);
    await f.run(() => layout.node.api(f.page, { do: "open", key: "template.html" }));
    assertEquals(await fs.isFile(moduleTemplate(f.app.modules.get(NAME)!).file, { ttl: 0 }), false);
  } finally { page5.access = access; await f.close(); }
});

test("studio: saving needs write access to the layout page, and takes only choices, colors and pictures", async () => {
  const f = await fixture();
  const { app, cm, page } = f, page5 = await cm.layoutPage(NAME);
  const api = (vars: Record<string, unknown>) => f.run(() => layout.node.api(page, vars));
  const color = async () => await app.settings.identity.brand.primaryColor;
  const access = page5.access;
  try {
    page5.access = () => Promise.resolve(1);
    assertEquals([await api({ do: "get" }), await api({ do: "save", brand: { primaryColor: "#123456" } })], [undefined, undefined]);
    assertEquals(await color() || "", "");

    page5.access = () => Promise.resolve(2);
    await api({ do: "save", design: { nav: "float", shape: "?" }, brand: { primaryColor: "#123456", accentColor: "red;}" }, logo: SVG });
    assertEquals([await color(), await app.settings.identity.brand.accentColor || ""], ["#123456", ""]);
    assertEquals((await file(app, "logo"))?.mime, "image/svg+xml");
    const state = await api({ do: "get" }) as { design: Record<string, string>; logo: string; files: unknown[] };
    assertEquals([state.design.nav, state.design.shape, !!state.logo, state.files], ["float", undefined, true, []]); // no fileEditor, no files
    await assertRejects(() => api({ do: "save", logo: "data:text/html;base64,PGI+" }));
    await api({ do: "save", logo: null });
    assertEquals(await file(app, "logo"), undefined);
  } finally { page5.access = access; await f.close(); }
});

test("studio: a dark background makes a dark page", async () => {
  const f = await fixture(), page5 = await f.cm.layoutPage(NAME), access = page5.access;
  const scheme = async () => (await f.run(() => layout.node.api(f.page, { do: "get" })) as { design: Record<string, string> }).design.scheme;
  const background = f.app.settings.identity.brand.backgroundColor;
  try {
    page5.access = () => Promise.resolve(2);
    await background("#faf6f0");
    assertEquals(await scheme(), "light");
    await background("#10151c");
    assertEquals(await scheme(), "dark");
  } finally { page5.access = access; await f.close(); }
});

test("studio: a site's title gives it a design, and without a model it stays as it is", async () => {
  const f = await fixture("ai"), { app } = f, org = globalThis.fetch;
  try {
    assertEquals(await designFor(app, "Forest Bakery"), false); // no model
    const model_id = await app.db.table("ai_model").insert({ name: "m" });
    const provider_id = await app.db.table("ai_provider").insert({ name: "p", type: "openrouter", endpoint: "http://model.test" });
    await app.db.table("ai_model_provider").insert({ model_id, provider_id });
    await app.db.table("ai_model_capability").insert({ model_id, capability: "text" });
    await f.page.set("name", "home");
    await f.render();
    const [section] = await (await f.page.cont("main")).conts();
    // first the font names, then the sheet: of it only what the grammar knows stays
    const answers = ["Archivo Black | Fraunces\nsection:nth-child(1) { color: #ffffff; background-color: #2f5d50; position: fixed }"];
    globalThis.fetch = () => Promise.resolve(Response.json({ choices: [{ message: { content: answers.shift() }, finish_reason: "stop" }] }));
    assertEquals(await designFor(app, "Forest Bakery"), true);
    const css = await fs.text(moduleTemplate(app.modules.get(NAME)!).css);
    assertStringIncludes(css, `[qcms-id="${section.id}"]`);
    assertEquals([css.includes("background-color: #2f5d50"), css.includes("position"), answers.length], [true, false, 0]);
    assertEquals((await f.cm.layoutPage(NAME)).settings.design(), { heading: "Archivo Black", text: "Fraunces" });
    await f.render();
    assertEquals([...f.ctx.res.html.styles].filter(url => url.includes("fontsource")).length, 2);
    assertEquals(await designFor(app, "Another one"), false); // only the first design
  } finally { globalThis.fetch = org; await f.close(); }
});

test("studio: bind only the section, never a grid item or a site-wide rule", () => {
  const rule = "section:nth-child(2) .u2-grid > div:nth-child(1) { padding: 2rem }";
  const old = filterCss(rule), fixed = filterCss(rule, [9, 42]);
  assertEquals(filterCss(editable(old)), old);
  assertStringIncludes(editable(fixed), 'section[qcms-id="42"] .u2-grid > div:nth-child(1)');
  for (const ids of [[42, 9], [7, 9, 42], [9], []]) assertEquals(filterCss(editable(fixed), ids), fixed);
  assertEquals(filterCss("section p {margin:0}", [42]), filterCss("section p {margin:0}"));
  for (const id of [0, -1, 1.5, Infinity]) assertThrows(() => filterCss(rule, [9, id]));
  assertThrows(() => filterCss(rule, [9]));
  assertThrows(() => filterCss('section[qcms-id="42"] footer {margin:0}'));
  assertThrows(() => filterCss('section[qcms-id="42"], body {margin:0}'));
});

test("studio: a new wish sees the current order and leaves other pages intact", () => {
  const rule = "section:nth-child(1) h1 { margin:0 }";
  const a = editable(filterCss(rule, [12])), b = editable(filterCss(rule, [34]));
  const { current, keep } = pageCss(a + b, [56, 12]);
  assertStringIncludes(current, "section:nth-child(2) h1");
  assertEquals(current.includes("34"), false);
  assertEquals(keep, b);
  assertEquals(editable(filterCss(keep + rule, [56, 12])), b + editable(filterCss(rule, [56])));
  assertThrows(() => filterCss(keep + rule.repeat(64), [56]));
});

test("studio: rebuild only allowed rules, even with malicious CSS mixed in", () => {
  const good = "section:nth-child(2) h1 { font-weight: 700 }";
  const bad = String.raw`
    @import "https://evil.test";
    @font-face { font-family: evil; src: url(//evil.test) }
    @media all { section { margin: 0 } }
    body, section, footer, #login, #studio-setup, .qgCMS { display:none }
    section:has(input[value^=a]) { margin: 1rem }
    section [href] { text-align:end }
    section h1, footer { padding: 1rem }
    section { & p { margin: 0 } --steal:url(//evil.test); background:url(//evil.test);
      font-family: var(--steal); position:fixed; inset:0; z-index:99999; transform:scale(9);
      margin:-2rem; display:none; opacity:0; visibility:hidden; pointer-events:none; outline:0;
      text-align:end !important; padding:calc(1rem); border:url(x); font-size:0; line-height:0;
      content:"</style><script>run()</script>"; background-image:u\72l(//evil.test);
    }`;
  const safe = filterCss(good);
  assertEquals(filterCss(bad + good), safe);
  assertStringIncludes(safe, 'main#content > [qcms-mod="cont.flexible"] > section');
  assertStringIncludes(safe, ':not([qcms-name="login"]');
  assertEquals(filterCss(editable(safe)), safe);
  for (const css of [bad, good + "section {", good.repeat(600), "section{color:#123456}",
    "section{color:#999999;background-color:#aaaaaa}", "section h1{font-size:4rem}"]) assertThrows(() => filterCss(css));
});

test("studio: only paired colors reach the frame, no computed or external font sources", () => {
  const page = "body {color:#ffffee; background-color:#04201a}";
  const css = filterCss(page + "section p {font-family:var(--font-1)}");
  assertStringIncludes(css, "--color-text: #ffffee; --color-bg: #04201a");
  assertEquals(filterCss(editable(css)), css);
  assertEquals(filterCss(page + "body {padding:4rem;display:grid;font-family:var(--font-2)} footer a {display:none}"), filterCss(page));
  for (const bad of ["body{color:#ffffff}", "body{color:#eeeeee;background-color:#ffffff}", "body{--color-text:#ffffff}",
    "section{font-family:var(--font-1,url(//evil.test))}", "section{font-family:var(--font-3)}", "section{font-family:Unknown}"])
    assertThrows(() => filterCss(bad));
});

test("studio: the review sees at most two exact names from the catalog", async () => {
  for (const brief of ["Lobster | Jost | Inter", "toString | Jost", "Redacted | Inter", "Inter | Libre Barcode 39", "Lobster | url(//evil.test)", "just words"]) {
    const expected = brief.startsWith("Lobster | Jost") ? { heading: "Lobster", text: "Jost" } : undefined;
    const answers = [brief + "\nsection {font-family:var(--font-2)}", "OK"];
    const result = await compose("a site", "title", {
      ask: async () => answers.shift()!,
      review: async (_, pair) => {
        assertEquals(pair, expected);
        return { wide: "desktop", narrow: "mobile", checks: "" };
      },
    });
    assertEquals(result.fonts, expected);
    assertEquals(answers.length, 0);
  }
});

test("studio: an optional sketch and at most two revisions, each checked before review", async () => {
  const answers = ["A poster", "section { margin:0 }", "section { padding:1rem; position:absolute }", "section { padding:2rem }"];
  let seen = 0, images = 0;
  const { css } = await compose("remove legal links", "title", {
    ask: async () => answers.shift()!,
    image: async () => { images++; return "sketch"; },
    review: async css => {
      seen++;
      assertEquals(css.includes("position"), false);
      return { wide: "desktop", narrow: "mobile", checks: "wrap" };
    },
  });
  assertEquals([images, seen, answers.length, css], [1, 3, 0, filterCss("section{padding:2rem}")]);
  await assertRejects(() => compose("wish", "title", {
    ask: async messages => messages.length > 2 ? "body{display:none}" : "section{margin:0}",
    review: async () => ({ wide: "desktop", narrow: "phone", checks: "" }),
  }));
});

test("studio: preview, apply, stale edits, errors, undo and custom files on the same site path", async () => {
  const f = await fixture(), layoutPage = await f.cm.layoutPage(NAME), access = layoutPage.access;
  const file = moduleTemplate(f.app.modules.get(NAME)!).css, sheet = site(f.app);
  const api = (css: string, before = "", action = "save") => f.run(() => layout.node.api(f.page, { do: action, css, before }));
  const a = "section {margin:0}", b = "section p {font-weight:700}";
  try {
    layoutPage.access = () => Promise.resolve(1);
    assertEquals(await api(a), undefined);
    layoutPage.access = () => Promise.resolve(2);
    const first = editable(filterCss(a));
    assertEquals(await api(a + "/* private */", "", "preview"), { css: filterCss(a), source: first });
    assertEquals(await api("", "", "preview"), { css: "", source: "" });
    assertEquals(await fs.isFile(file, { ttl: 0 }), false);
    await api(a);
    for (const css of ["section {", "footer{display:none}", "section{position:fixed}"]) await assertRejects(() => api(css, first));
    const before = layoutPage.settings.design();
    await assertRejects(() => f.run(() => layout.node.api(f.page, { do: "save", css: b, before: "", design: { nav: "side" } })));
    assertEquals(layoutPage.settings.design(), before);
    assertEquals(await fs.text(file), filterCss(a));
    await api(b, first);
    const state = await sheet.get();
    assertEquals(state, { current: editable(filterCss(b)), previous: first });
    await api(state!.previous!, state!.current);
    assertEquals(await fs.text(file), filterCss(a));
    await fs.write(file, "body { margin: 1em }");
    assertEquals(await sheet.get(), undefined);
    await assertRejects(() => api(a));
    assertEquals(await fs.text(file), "body { margin: 1em }");
  } finally { layoutPage.access = access; await f.close(); }
});

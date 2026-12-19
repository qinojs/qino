import { test } from "node:test";
import { App, fs, requestStorage } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { file } from "@qino/qino/identity";
import { assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";

import { cms as layout } from "../plugin.ts";
import { alike, dominant, isDark, palettes, toHex, toOklch } from "../pub/colors.js";
import { CHOICES, design, fontVars, PAIRS, sheets } from "../pub/design.js";
import fonts from "../pub/fonts.json" with { type: "json" };

const NAME = "cms.layout.studio";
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
    [["--font-text", `"ABeeZee", sans-serif`], ["--font-heading", `"Source Serif 4 Variable", serif`]]);
  assertEquals(fontVars(design(null, fonts), fonts).map(([, value]) => value), ["initial", "initial"]);
  assertEquals(sheets("Source Serif 4", "rv"), ["https://cdn.jsdelivr.net/npm/@fontsource-variable/source-serif-4@5/index.css"]);
  assertEquals(sheets("Open Sans", "sb").map((url) => url.split("/").pop()), ["400.css", "700.css"]);
});

async function fixture() {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add(NAME);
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
    await (await f.cm.layoutPage(NAME)).settings.design({ nav: "side", heading: "Playfair Display", text: "Inter" });
    assertStringIncludes(await f.render(), `data-nav="side"`);
    assertEquals([...f.ctx.res.html.styles].filter((s) => s.includes("fontsource")).length, 2);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes(`--font-heading:"Playfair Display Variable", serif`)), true);
  } finally { await f.close(); }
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
    assertEquals([state.design.nav, state.design.shape, !!state.logo, state.files], ["float", "soft", true, []]); // files are for ADMIN
    await assertRejects(() => api({ do: "save", logo: "data:text/html;base64,PGI+" }));
    await api({ do: "save", logo: null });
    assertEquals(await file(app, "logo"), undefined);
  } finally { page5.access = access; await f.close(); }
});

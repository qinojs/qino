import { test } from "node:test";
import { App, fs, getCtx, requestStorage } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { file } from "@qino/qino/identity";
import { assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";

import { designFor } from "../mod.ts";
import { cms as layout } from "../plugin.ts";
import { alike, dominant, isDark, palettes, toHex, toOklch } from "../pub/colors.js";
import { BACKS, backVars } from "../pub/backs.js";
import { chance, CHOICES, design, fontVars, MANY, PAIRS, sheets } from "../pub/design.js";
import { ask, ASPECTS, suggest } from "../pub/wish.js";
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
  const { card, back, mark, hero } = design({ card: "lift x tint", back: "none", hero: "" }, fonts);
  assertEquals([card, back, mark, hero], ["tint lift", "", "line", ""]); // any number, in their order
  for (let i = 0; i < 50; i++) { const { design: some } = chance(); assertEquals(design(some, fonts), { ...design(null, fonts), ...some }); }
  for (const font of Object.values(PAIRS).flat()) assertEquals([font, !font || Object.hasOwn(fonts, font)], [font, true]);
});

test("studio: fonts become variables and stylesheets", () => {
  assertEquals(fontVars(design({ heading: "Source Serif 4", text: "ABeeZee" }, fonts), fonts),
    [["--font-text", `"ABeeZee", sans-serif`], ["--font-heading", `"Source Serif 4 Variable", serif`]]);
  assertEquals(fontVars(design(null, fonts), fonts).map(([, value]) => value), ["initial", "initial"]);
  assertEquals(sheets("Source Serif 4", "rv"), ["https://cdn.jsdelivr.net/npm/@fontsource-variable/source-serif-4@5/index.css"]);
  assertEquals(sheets("Open Sans", "sb").map((url) => url.split("/").pop()), ["400.css", "700.css"]);
});

/** A model's answers: the first option of each aspect unless told otherwise, and nothing asked for. */
function weighed(given: Record<string, Record<string, number>>, asked: string[] = [], whole = 0) {
  const yes = (p: number) => ({ probabilities: { yes: p, no: 1 - p } });
  return {
    whole: yes(whole),
    ...Object.fromEntries(Object.entries(ASPECTS).flatMap(([key, [, , options]]) => [
      [key, { probabilities: given[key] ?? { [Object.keys(options)[0]]: 1 } }], [key + "_asked", yes(asked.includes(key) ? .9 : .1)],
    ])),
  };
}

test("studio: every background draws something, and none breaks out of its style", () => {
  for (const key of BACKS) {
    const [paint, mask] = backVars([key]).map(([, value]) => value);
    assertEquals([key, (paint !== "none") !== (mask !== backVars([])[1][1]), /[<>;{}]/.test(paint + mask)], [key, true, false]);
  }
});

test("studio: a wish only offers what can be chosen", () => {
  const { content, questions } = ask("Ein Bauernhof", design({ nav: "side" }, fonts));
  assertStringIncludes(content, "Ein Bauernhof");
  assertStringIncludes(content, "left side");
  for (const [key, list] of [...Object.entries(CHOICES), ...(["head", "foot"] as const).map((key) => [key, ["plain", ...MANY[key]]] as const)]) if (key in ASPECTS) assertEquals([key, Object.keys((questions[key] as { options: object }).options).sort()], [key, [...list].sort()]);
  for (const key of Object.keys(ASPECTS.palette[2])) assertEquals([key, key in palettes("#123456")], [key, true]);
  const now = design(null, fonts), every = Object.keys(ASPECTS.fonts[2]);
  for (const font of every) for (const part of [suggest(weighed({ fonts: { [font]: 1 } }, ["fonts"]), now, false)[0].design]) // all are in the list
    for (const name of Object.values(part)) assertEquals([name, !name || Object.hasOwn(fonts, name)], [name, true]);
});

test("studio: a description gives three looks, a change only what was asked for", () => {
  const now = design({ width: "wide" }, fonts);
  const look = { color: { olive: .4, leaf: .3, brown: .3 }, fonts: { rustic: .5, soft: .3, clear: .2 }, palette: { warm: .6, clear: .4 }, nav: { side: .4, top: .35, center: .25 }, size: { loud: .9, normal: .1 } };
  const all = suggest(weighed(look, [], .9), now, false);
  assertEquals(all.map((s) => [s.color, s.palette, s.design.heading, s.design.size]),
    [["#76753a", "warm", "Fraunces", "loud"], ["#4c8a3f", "warm", "Nunito", "loud"], ["#6f4e37", "clear", "Hanken Grotesk", "loud"]]);
  assertEquals(all[0].design.nav, undefined); // too unsure to move the menu
  assertEquals(suggest(weighed(look, [], .9), now, true).some((s) => s.color), false); // the logo's stay
  assertEquals(suggest(weighed(look, ["color"], .9), now, true)[0].color, "#76753a");

  assertEquals(suggest(weighed({ ...look, scheme: { dark: .9, light: .1 } }, ["scheme"]), now, false), [{ design: { scheme: "dark" } }]);
  assertEquals(suggest(weighed(look, ["nav", "size"]), now, false), [{ design: { nav: "side", size: "loud" } }]);
  assertEquals(suggest(weighed({ shape: { soft: .8, round: .2 } }, ["shape"]), now, false), [{ design: { shape: "round" } }]); // asked, so not what it is already
  const head = (current: string, wished: string) => suggest(weighed({ head: { [wished]: 1 } }, ["head"]), design({ head: current }, fonts), false)[0].design.head;
  assertEquals([head("line tint", "shadow"), head("line tint", "fill"), head("", "blur"), head("line", "plain")], ["line tint shadow", "line fill", "blur", "plain"]); // comes on top
  const faint = { ...weighed({ scheme: { dark: 1 } }, ["scheme"]), palette_asked: { probabilities: { yes: .6 } } };
  assertEquals(suggest(faint, now, false), [{ design: { scheme: "dark" } }]); // what is asked for less clearly is not meant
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
    for (const key of Object.keys(MANY)) assertStringIncludes(out, `data-${key}="${["mark", "foot"].includes(key) ? "line" : ""}"`);
    assertStringIncludes(out, "<h1>Example &amp; more</h1>");
    assertStringIncludes(out, "Skip to content");
    assertEquals([...f.ctx.res.html.styles].some((s) => s.includes("fontsource")), false);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes("--back-")), false);
    await (await f.cm.layoutPage(NAME)).settings.design({ back: "waves glow", nav: "side", heading: "Playfair Display", text: "Inter" });
    assertStringIncludes(await f.render(), `data-nav="side"`);
    assertEquals([...f.ctx.res.html.styles].filter((s) => s.includes("fontsource")).length, 2);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes(`--font-heading:"Playfair Display Variable", serif`)), true);
    const [[, paint], [, mask]] = backVars(["glow", "waves"]);
    assertEquals([...f.ctx.res.html.inlineStyles].some((s) => s.includes(`--back-paint:${paint};--back-mask:${mask}`)), true);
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
    assertEquals(await api({ do: "suggest", wish: "dark" }), { suggestions: [] });
    assertEquals(await api({ do: "suggest", wish: " " }), undefined);
  } finally { console.error = log; page5.access = access; await f.close(); }
});

test("studio: who designs the site edits its CSS, only ADMIN the template, which may hold scripts", async () => {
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
    assertEquals([await keys(2), await keys(3)], [["main.css"], ["template.html", "main.css"]]);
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
    assertEquals([state.design.nav, state.design.shape, !!state.logo, state.files], ["float", "soft", true, []]); // no fileEditor, no files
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
    await app.db.table("ai_model_capability").insert({ model_id, capability: "structured" });
    // a model that sees a whole description, wants dark forest green, warm paper, rustic fonts, and else is unsure
    const sure: Record<string, string> = { whole: "yes", color: "forest", palette: "warm", fonts: "rustic" };
    globalThis.fetch = async (_url, init) => {
      const { properties } = JSON.parse(String(init!.body)).response_format.json_schema.schema;
      const answer = Object.fromEntries(Object.entries<{ properties: object }>(properties).map(([name, { properties: options }]) => {
        const names = Object.keys(options), best = sure[name] ?? (names.includes("no") ? "no" : names[0]);
        return [name, Object.fromEntries(names.map((n) => [n, n === best ? (sure[name] ? .9 : .4) : (sure[name] ? .1 / (names.length - 1) : .6 / (names.length - 1))]))];
      }));
      return Response.json({ choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }] });
    };
    assertEquals(await designFor(app, "Forest Bakery"), true);
    const brand = app.settings.identity.brand, look = design((await f.cm.layoutPage(NAME)).settings.design(), fonts);
    assertEquals([await brand.primaryColor, await brand.backgroundColor, look.heading, look.nav], ["#2f5d50", "#faf6f0", "Fraunces", "top"]);
  } finally { globalThis.fetch = org; await f.close(); }
});

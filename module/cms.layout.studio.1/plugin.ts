import { fileURLToPath } from "node:url";
import { fs, getCtx, hee } from "@qino/qino";
import { ADMIN, WRITE } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { editorUrl } from "@qino/qino/fileEditor";
import { file as identityFile } from "@qino/qino/identity";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };
import { draft } from "./lib/compose.ts";
import { editable, filterCss } from "./lib/css.ts";
import { site, SITE_CSS } from "./lib/site.ts";
import { saveTexts, writeTexts } from "./lib/texts.ts";
import { addressIn, visit } from "./lib/visit.ts";
import { backVars } from "./pub/backs.js";
import { toOklch } from "./pub/colors.js";
import { basics, simple, CHOICES, COLORS, design, FONT_CDN, fontVars, MANY, sheets, words } from "./pub/design.js";
import FONTS from "./pub/fonts.json" with { type: "json" };
import { ask, describes, suggest } from "./pub/wish.js";

import type { App, Ctx, TemplatePlaceholder } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const U2_VERSION = "2.0.0-beta.32"; // pinned: the css is written against it
const U2_ASSETS = [
  "css/norm/norm.css", "css/base/base.css",
  "css/classless/variables.css", "css/classless/classless.css", "css/classless/more.css",
  "class/width/width.css", "class/grid/grid.css", "class/flex/flex.css",
  "attr/skin/skin.css",
  "el/responsive/responsive.css", "el/responsive/responsive.js", "u2/auto.js",
];
const WISH = 1000; // characters of a wish
const ABOUT = 12_000; // and of what the website said until now
const GIST = 1500; // enough of it for a design

/** The choices sit on the layout page: one design for every page that uses the layout. */
const chosen = async (node: Node) => look(node.app, (await node.cms.layoutPage(name)).settings.design());

/** The design in force: a background that is dark already makes a dark page. */
async function look(app: App, stored: Record<string, unknown> | null) {
  const chosen = design(stored, FONTS), background = String(await app.settings.identity.brand.backgroundColor ?? "");
  if (/^#[\da-f]{6}$/i.test(background) && toOklch(background)[0] < .5) chosen.scheme = "dark";
  return chosen;
}

export const templatePlaceholders: Record<string, TemplatePlaceholder<Node>> = {
  ...Object.fromEntries(Object.keys({ ...CHOICES, ...MANY }).map((key) => [key, async (_app: App, node: Node) => ({ text: (await chosen(node))[key] })])),
  fit: async (_app, node) => ({ text: simple((await node.cms.layoutPage(name)).settings.design()) ? " -fit" : "" }),
  skip: async (app) => ({ text: await app.t.in(name)`Skip to content` }),
  menu: async (app) => ({ text: await app.t.in(name)`Menu` }),
  totop: async (app) => ({ text: await app.t.in(name)`To the top` }),
  close: async (app) => ({ text: await app.t.in(name)`Close` }),
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { styles, inlineStyles, link } = ctx.res.html;
  u2.pin(ctx, U2_VERSION);
  u2.assets(ctx, U2_ASSETS);
  // their media keeps them from blocking the first paint; norm and base are layered, so order is no matter
  link["@u2/css/base/print.css"] = { rel: "stylesheet", media: "print" };
  link["@u2/css/base/nomotion.css"] = { rel: "stylesheet", media: "(prefers-reduced-motion)" };
  await u2.identity(ctx);
  const now = await chosen(node), fonts = new Set([now.text, now.heading].filter(Boolean));
  if (now.back) inlineStyles.add(`#container.studio{${backVars(words(now.back)).map(([key, value]) => `${key}:${value}`).join(";")}}`);
  if (fonts.size) {
    for (const source of FONT_CDN) ctx.res.csp["style-src"][source] = true; // uncdn serves from this site what is listed here
    for (const font of fonts) for (const url of sheets(font, FONTS[font as keyof typeof FONTS])) styles.add(url);
    inlineStyles.add(`html{${fontVars(now, FONTS).map(([key, value]) => `${key}:${value}`).join(";")}}`);
  }

  const template = moduleTemplate(node.module!);
  const fresh = !(await node.conts()).some((c) => c.vs.name === "main");
  const out = await template.render(node);
  return fresh && await starter(node) ? template.render(node) : out;
}

/** A new main starts with a section whose text holds an editable h1; an emptied main stays empty. */
async function starter(page: Node) {
  const main = (await page.conts()).find((c) => c.vs.name === "main");
  if (main?.vs.module !== "cms.cont.flexible" || (await main.conts()).length) return false;
  await page.app.db.transaction(async () => {
    await main.settings.__inited(true);
    const section = await main.createCont({ module: "cms.cont.section" });
    const text = await section.cont("main", "cms.cont.text");
    for (const lang of page.app.languages.all)
      await text.text("main", lang, `<h1>${hee((await page.showTitle(lang)).plain())}</h1>`);
  });
  return true;
}

/** For the setup bar. Who may write the layout page designs the site and its CSS; the template, which may hold
 *  scripts, is only for ADMIN. */
async function api(node: Node, vars: Record<string, unknown>) {
  if (!["get", "save", "preview", "open", "visit", "suggest", "write"].includes(String(vars.do))) return;
  const { app } = node, layout = await node.cms.layoutPage(name), access = await layout.access();
  if (access < WRITE) return;
  const { file, css, shipped } = moduleTemplate(node.module!);
  const files: Record<string, string> = access >= ADMIN ? { "template.html": file, "main.css": css } : {};

  if (vars.do === "open") { // code runs in the app's origin
    const key = String(vars.key);
    if (!Object.hasOwn(files, key) || await fs.isFile(files[key], { ttl: 0 })) return;
    await fs.mkdir(files[key].replace(/[^/]+$/, ""));
    await fs.write(files[key], key === "main.css" ? SITE_CSS : shipped.protocol === "file:" ? await fs.text(fileURLToPath(shipped)) : await (await fetch(shipped)).text(), { createNew: true });
    return;
  }
  const sheet = site(app);
  const modern = simple(layout.settings.design());
  if (vars.do === "preview") return { css: vars.css === "" ? "" : filterCss(String(vars.css)) };
  const wish = String(vars.wish ?? "").trim().slice(0, WISH), about = String(vars.about ?? "").trim().slice(0, ABOUT);
  const failed = (e: unknown) => console.error(`[${name}]`, e);
  if (vars.do === "visit") { // the website in the wish: what it says, and its logo
    const url = addressIn(wish);
    return url ? visit(app, url).catch((e) => (failed(e), { failed: new URL(url).hostname })) : {};
  }
  if (vars.do === "suggest") {
    const current = design(Object(vars.design), FONTS);
    if (!wish) return;
    const { content, questions } = ask(about ? `${wish}\n${about.slice(0, GIST)}` : wish, current);
    try {
      if (modern && await sheet.get()) {
        const css = await draft(app, wish, String(vars.page ?? "").slice(0, GIST) + about.slice(0, GIST));
        return { suggestions: [{ css, source: editable(css) }], whole: true };
      }
      const answers = await (await import("@qino/qino/ai")).decide(app, { content, questions });
      if (about) answers.whole.probabilities.yes = 1; // a whole website tells what it is about
      return { suggestions: suggest(answers, current, !!vars.logo), whole: describes(answers) };
    } catch (e) { failed(e); return { suggestions: [] }; }
  }
  if (vars.do === "write") {
    if (wish) return { texts: await writeTexts(app, await node.page(), getCtx().lang, { wish, about }).catch(failed) ?? {} };
    return;
  }
  if (vars.do === "save") {
    if (vars.css !== undefined && typeof vars.css !== "string") throw Error("Invalid CSS");
    if (vars.css) filterCss(vars.css as string);
    const { logo } = vars, brand = Object(vars.brand), colors = app.settings.identity.brand;
    for (const key in COLORS) if (/^#[\da-f]{6}$/i.test(brand[key])) await colors[key](brand[key]);
    if (logo !== undefined) await setLogo(app, logo);
    const next = design(Object(vars.design), FONTS);
    await layout.settings.design(modern ? basics(next) : next);
    if (vars.texts) await saveTexts(app, await node.page(), getCtx().lang, Object(vars.texts));
    if (typeof vars.css === "string") await sheet.save(vars.css, String(vars.before ?? ""));
    return { done: true };
  }
  const { primaryColor, accentColor, backgroundColor } = app.settings.identity.brand;
  const [primary, accent, background, logo] = await Promise.all([primaryColor, accentColor, backgroundColor, identityFile(app, "logo")]);
  return {
    design: await look(app, layout.settings.design()),
    brand: { primaryColor: primary, accentColor: accent, backgroundColor: background },
    logo: logo ? await logo.url() : "",
    ai: await hasAi(app),
    modern, sheet: await sheet.get(), cssUrl: node.module!.dataUrl + "pub/main.css",
    files: Object.entries(files).map(([key, path]) => ({ key, url: editorUrl(path) })).filter((f) => f.url),
  };
}

/** Whether a model is there to ask: ai is optional, and without it the bar has no field for wishes. */
async function hasAi(app: App) {
  if (!app.modules.linked("ai")) return false;
  const { candidates } = await import("@qino/qino/ai");
  return (await Promise.all(["decide", "structured", "text"].map((way) => candidates(app, way, "")))).some((found) => found.length);
}

/** The identity's logo: a data url, or null for none. */
async function setLogo(app: App, source: unknown) {
  const old = await identityFile(app, "logo"), table = app.db.table("identity_file");
  if (source === null) await table.delete("logo");
  else {
    if (!String(source).startsWith("data:image/")) throw new Error("Choose an image");
    const fresh = await app.dbFiles.add(String(source));
    if (!fresh.mime.startsWith("image/")) { await fresh.remove(); throw new Error("Choose an image"); }
    await fresh.access(true);
    await table.ensure({ name: "logo", file_id: fresh.id });
    if (old?.id === fresh.id) return;
  }
  if (old && !await old.used()) await old.remove();
}

export const cms = { node: { css: ["pub/main.css"], js: ["pub/main.js"], render, widget: "pub/widget.js", api } };

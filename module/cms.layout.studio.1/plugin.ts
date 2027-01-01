import { fileURLToPath } from "node:url";
import { fs, getCtx, hee } from "@qino/qino";
import { ADMIN, WRITE } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { editorUrl } from "@qino/qino/fileEditor";
import { file as identityFile } from "@qino/qino/identity";
import { uncdn } from "@qino/qino/uncdn";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };
import { draft, ideas, mend } from "./lib/compose.ts";
import { editable, filterCss, pageCss } from "./lib/css.ts";
import { follow, start } from "./lib/jobs.ts";
import { site, SITE_CSS } from "./lib/site.ts";
import { saveTexts, writeTexts } from "./lib/texts.ts";
import { addressIn, visit } from "./lib/visit.ts";
import { toOklch } from "./pub/colors.js";
import { CHOICES, COLORS, design, FONT_CDN, fontVars, sheets } from "./pub/design.js";
import FONTS from "./pub/fonts.json" with { type: "json" };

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
const GIST = 4000; // enough of it for a design
const PAGE = 40_000; // and of the page

/** The choices sit on the layout page: one design for every page that uses the layout. */
const chosen = async (node: Node) => look(node.app, (await node.cms.layoutPage(name)).settings.design());

/** The design in force: a background that is dark already makes a dark page. */
async function look(app: App, stored: Record<string, unknown> | null) {
  const chosen = design(stored, FONTS), background = String(await app.settings.identity.brand.backgroundColor ?? "");
  if (/^#[\da-f]{6}$/i.test(background) && toOklch(background)[0] < .5) chosen.scheme = "dark";
  return chosen;
}

export const templatePlaceholders: Record<string, TemplatePlaceholder<Node>> = {
  ...Object.fromEntries(Object.keys(CHOICES).map((key) => [key, async (_app: App, node: Node) => ({ text: (await chosen(node))[key] })])),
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
  if (!["get", "save", "preview", "open", "visit", "ideas", "suggest", "mend", "job", "write"].includes(String(vars.do))) return;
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
  const sheet = site(app), sections = Array.isArray(vars.sections) ? vars.sections : undefined;
  if (vars.do === "preview") {
    const css = vars.css === "" ? "" : filterCss(String(vars.css));
    return { css, source: editable(css) };
  }
  const wish = String(vars.wish ?? "").trim().slice(0, WISH), about = String(vars.about ?? "").trim().slice(0, ABOUT);
  const failed = (e: unknown) => console.error(`[${name}]`, e);
  if (vars.do === "visit") { // the website in the wish: what it says, and its logo
    const url = addressIn(wish);
    return url ? visit(app, url).catch((e) => (failed(e), { failed: new URL(url).hostname })) : {};
  }
  if (vars.do === "job") return follow(app, String(vars.id));
  if (["ideas", "suggest", "mend"].includes(String(vars.do))) { // takes minutes: the bar asks for it with "job"
    if (!wish) return;
    const { current, keep } = pageCss(String(vars.current ?? ""), sections);
    const order = { wish, current, html: String(vars.html ?? "").slice(0, PAGE), about: about.slice(0, GIST), idea: String(vars.idea ?? "").slice(0, WISH),
      model: app.dev && vars.model ? String(vars.model) : undefined };
    return { id: start(app, async (signal) => {
      if (vars.do === "ideas") return ideas(app, { ...order, signal });
      const { css, ...rest } = vars.do === "mend"
        ? await mend(app, { ...order, signal }, [vars.problems].flat().slice(0, 30).map((text) => String(text).slice(0, 300)))
        : await draft(app, { ...order, signal });
      const whole = keep ? filterCss(editable(css) + keep) : css;
      return { ...rest, css: whole, source: editable(whole) };
    }) };
  }
  if (vars.do === "write") {
    if (wish) return { texts: await writeTexts(app, await node.page(), getCtx().lang, { wish, about }).catch(failed) ?? {} };
    return;
  }
  if (vars.do === "save") {
    const apply = async () => {
      const { logo } = vars, brand = Object(vars.brand), colors = app.settings.identity.brand;
      if (logo !== undefined) await setLogo(app, logo);
      for (const key in COLORS) if (/^#[\da-f]{6}$/i.test(brand[key])) await colors[key](brand[key]);
      if (vars.design) await layout.settings.design(design(Object(vars.design), FONTS));
      if (vars.texts) await saveTexts(app, await node.page(), getCtx().lang, Object(vars.texts));
    };
    if (vars.css === undefined) await apply();
    else if (typeof vars.css === "string" && typeof vars.before === "string") await sheet.save(vars.css, vars.before, apply);
    else throw Error("Invalid CSS");
    return { done: true };
  }
  for (const source of FONT_CDN) uncdn(app).origins.add(source); // font previews before the first pair is saved
  const { primaryColor, accentColor, backgroundColor } = app.settings.identity.brand;
  const [primary, accent, background, logo] = await Promise.all([primaryColor, accentColor, backgroundColor, identityFile(app, "logo")]);
  return {
    design: await look(app, layout.settings.design()),
    brand: { primaryColor: primary, accentColor: accent, backgroundColor: background },
    logo: logo ? await logo.url() : "",
    ai: !!(await models(app)).length,
    models: app.dev ? await models(app) : [], // to compare them; online the site's AI settings decide
    sheet: await sheet.get(), cssUrl: node.module!.dataUrl + "pub/main.css",
    files: Object.entries(files).map(([key, path]) => ({ key, url: editorUrl(path) })).filter((f) => f.url),
  };
}

/** The models there are to ask: ai is optional, and without it the bar has no field for wishes. */
async function models(app: App) {
  if (!app.modules.linked("ai")) return [];
  const { candidates } = await import("@qino/qino/ai");
  return [...new Set((await candidates(app, "text", "")).map((c) => c.model))];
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

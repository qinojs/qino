import { hee } from "@qino/qino";
import { ADMIN, WRITE } from "@qino/qino/cms";
import { moduleTemplate } from "@qino/qino/cms.templateParser";
import { editorUrl } from "@qino/qino/fileEditor";
import * as u2 from "@qino/qino/u2";

import { codeFiles } from "./codeFiles.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, TemplatePlaceholder } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { api } from "./api.ts";

const { name } = manifest;

// Pinned on purpose: the layout CSS is written against it, so a CMS update cannot break existing sites.
const U2_VERSION = "1.6.0";
const U2_ASSETS = [
  "css/norm/norm.css", "css/base/base.css",
  "css/classless/variables.css", "css/classless/classless.css", "css/classless/more.css",
  "class/width/width.css", "class/flex/flex.css", "class/unstyle/unstyle.css", "u2/auto.js",
];

const CONTAINERS = new Set(["normal", "narrow", "full"]);
const SIDEBARS = new Set(["none", "left", "right"]);
const FOOT_COLS = new Set(["1", "2", "3", "4"]);

const pick = (allowed: Set<string>, fallback: string, ...values: unknown[]) => {
  for (const v of values) {
    const s = String(v ?? "");
    if (allowed.has(s)) return s;
  }
  return fallback;
};

/** The u2 release the layout loads: its global layout page's, else the pin; `qino`: qino's own (undefined). */
const u2Version = (layout: Node) => {
  const version = String(layout.settings.u2Version() ?? "");
  if (version === "qino") return;
  return /^\d+\.\d+\.\d+$/.test(version) ? version : U2_VERSION;
};

/** Layout-structural settings only; colors, font, width and radius live in identity and wp.customizer. */
const settingsSchema = {
  properties: {
    container: {
      type: "string",
      enum: ["", "normal", "narrow", "full"],
      default: "",
      description: "Content width (empty inherits the layout default).",
    },
    sidebar: {
      type: "string",
      enum: ["", "none", "left", "right"],
      default: "",
      description: "Shared sidebar position (empty inherits the layout default).",
    },
    stickyHeader: {
      type: "boolean",
      default: false,
      description: "Keep the header visible while scrolling (layout default).",
    },
    showTagline: {
      type: "boolean",
      default: false,
      description: "Show the identity description below the site name (layout default).",
    },
    footerColumns: {
      type: "string",
      enum: ["", "1", "2", "3", "4"],
      default: "",
      description: "Footer column count (empty adapts automatically to content).",
    },
    u2Version: {
      type: "string",
      default: "",
      description: "Pinned u2 release or 'qino' to follow Qino's own release.",
    },
  },
};

const layoutOf = (node: Node) => node.cms.layoutPage(name);

export const templatePlaceholders: Record<string, TemplatePlaceholder<Node>> = {
  container: async (_app, node) => ({ text: pick(CONTAINERS, "normal", node.settings.container(), (await layoutOf(node)).settings.container()) }),
  sidebar: async (_app, node) => ({ text: pick(SIDEBARS, "none", node.settings.sidebar(), (await layoutOf(node)).settings.sidebar()) }),
  stickyHeader: async (_app, node) => ({ text: (await layoutOf(node)).settings.stickyHeader() ? "1" : "0" }),
  showTagline: async (_app, node) => ({ text: (await layoutOf(node)).settings.showTagline() ? "1" : "0" }),
  footerColumns: async (_app, node) => ({ text: pick(FOOT_COLS, "auto", (await layoutOf(node)).settings.footerColumns()) }),
  year: () => Promise.resolve({ text: String(new Date().getFullYear()) }),
  skip: async (app: App) => ({ text: await app.t.in(name)`Skip to content` }),
  menu: async (app: App) => ({ text: await app.t.in(name)`Menu` }),
  close: async (app: App) => ({ text: await app.t.in(name)`Close` }),
  sidebarLabel: async (app: App) => ({ text: await app.t.in(name)`Sidebar` }),
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  if (await node.edit()) await codeFiles(node).create();

  const layout = await node.cms.layoutPage(name);
  const version = u2Version(layout);
  if (version) u2.pin(ctx, version);
  u2.assets(ctx, U2_ASSETS);
  ctx.res.html.link["@u2/css/base/print.css"] = { rel: "stylesheet", media: "print" };
  ctx.res.html.link["@u2/css/base/nomotion.css"] = { rel: "stylesheet", media: "(prefers-reduced-motion)" };
  await u2.identity(ctx);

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

/** Panel API: per-page overrides (for page writers), global layout defaults (for layout writers),
 *  and code file editor links (for layout ADMIN only). */
const panelApi = async (node: Node, vars: Record<string, unknown>) => {
  if (vars.do !== "getLayout" && vars.do !== "openFile") return;
  const layout = await node.cms.layoutPage(name);
  const [pageAccess, layoutAccess] = await Promise.all([node.access(), layout.access()]);
  if (pageAccess < WRITE && layoutAccess < WRITE) return;
  const files = codeFiles(node), code = layoutAccess >= ADMIN;
  if (vars.do === "openFile") return code && (vars.key === "html" || vars.key === "css") && await files.open(vars.key);
  return {
    page: {
      id: node.id,
      canWrite: pageAccess >= WRITE,
      container: String(node.settings.container() ?? ""),
      sidebar: String(node.settings.sidebar() ?? ""),
    },
    layout: layoutAccess >= WRITE ? {
      id: layout.id,
      container: pick(CONTAINERS, "normal", layout.settings.container()),
      sidebar: pick(SIDEBARS, "none", layout.settings.sidebar()),
      stickyHeader: !!layout.settings.stickyHeader(),
      showTagline: !!layout.settings.showTagline(),
      footerColumns: String(layout.settings.footerColumns() ?? ""),
      u2Version: String(layout.settings.u2Version() ?? ""),
      u2Default: U2_VERSION,
      files: (code ? ["html", "css"] as const : [])
        .map((key) => ({ key, name: files[key].split("/").pop()!, url: editorUrl(files[key]) })).filter((f) => f.url),
    } : null,
  };
};

export const cms = {
  node: {
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    settingsSchema,
    widget: "pub/widget.js",
    api: panelApi,
  },
};

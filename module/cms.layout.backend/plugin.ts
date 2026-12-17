import { fs, html, moduleIcon } from "@qino/qino";
import { addUiStyles } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";
import { imageUrl } from "@qino/qino/user.image";

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

// Keep the SVG inline for CSS recoloring; read the public asset once per app.
// Switch to an import with { type: "text" } once supported Node versions need no flag.
const icons = new WeakMap<App, HtmlString>();
export async function init(app: App) {
  const dir = app.modules.get("cms.layout.backend")!.pubDir;
  const svg = await fs.text(dir + "/logo-wide.svg").catch(() => "");
  icons.set(app, html.raw(svg || "Qino"));
}

async function render(node: Node, {ctx}: { ctx: Ctx }) {

  const app = node.app;
  const resHtml = ctx.res.html;
  
  resHtml.class.add("qgCMS");
  resHtml.scripts.add(ctx.req.moduleUrl + "cms/pub/js/cms.js");

  u2.assets(ctx, [
    "css/norm/norm.css",
    "css/base/base.css",
    "css/classless/variables.css",
    "css/classless/classless.css",
    "css/classless/more.css",
    "class/flex/flex.css",
    "class/grid/grid.css",
    "class/stack/stack.css",
    "class/unstyle/unstyle.css",
    "class/card/card.css",
    "class/table/table.css",
    "class/badge/badge.css",
    "el/breadcrumb/breadcrumb.css",
    "el/bytes/bytes.css",
    "el/buttongroup/buttongroup.css",
    "el/accordion/accordion.css",
    "el/ico/ico.css",
    "el/tabs/tabs.css",
    "el/code/code.css",
    "el/menubutton/menubutton.css",
    "el/tree/tree.css",
    "el/fields/fields.css",
    "el/ico/ico.js",
    "el/breadcrumb/breadcrumb.js",
    "el/time/time.js",
    // "attr/href/href.js",
    // "attr/confirm/confirm.js",
    // "el/buttongroup/buttongroup.js",
    // "el/accordion/accordion.js",
    // "el/tabs/tabs.js",
    // "el/code/code.js",
    // "el/bytes/bytes.js",
    // "attr/movable/movable.js",
    // "el/menubutton/menubutton.js",
    "u2/auto.js", // fetches additional elements used by backend modules
  ]);

  await addUiStyles(ctx);
  const page = await node.page();

  // Create default cont if none exists
  if (!(await node.conts()).length) await node.cont("main");

  // Nav: get backend root page and its children
  const backendRoot = await node.cms.nodeByPath(["backend"]);
  const navItems = backendRoot ? [...(await backendRoot.children({ access: 1, visible: true })).values()] : [];

  /** Nav levels, as deep as the tree goes; only the active branch expands, only level 1 shows the
   *  module icon. */
  async function nav(nodes: Node[], level: number): Promise<HtmlString> {
    return html.join(await Promise.all(nodes.map(async (child) => {
      const active = await page.in(child);
      const subs = [...(await child.children({ access: 1, visible: true })).values()];
      const sub = active && subs.length ? html`<ul>${await nav(subs, level + 1)}</ul>` : "";
      const mod = level === 1 ? app.modules.get(String((await child.conts())[0]?.vs?.module ?? "")) : undefined;
      const use = moduleIcon(mod);
      const icon = use ? html`<svg width=24 height=24 aria-hidden=true style="flex-shrink:0; height:1.5em; vertical-align:-23.8%">${use}</svg> ` : "";
      const subIcon = subs.length
        ? html`<u2-ico class=-subIcon icon="${active ? "expand_less" : "expand_more"}" aria-hidden=true>${active ? "⌃" : "⌄"}</u2-ico>`
        : "";
      const classes = `-item ${active ? "-active" : ""} ${subs.length ? "-hasSub" : ""}`;
      const current = child.id !== undefined && child.id === page.id ? html` aria-current=page` : "";
      return html`<li><a class="${classes}" style="--level:${level}" href="${await child.url()}"${current}>${icon}${
        await (await child.title()).string()}${subIcon}</a>${sub}`;
    })));
  }
  const navHtml = await nav(navItems, 1);

  // Language switcher
  const allLangs = app.languages.all;
  let langHtml: HtmlString | string = "";
  if (allLangs.length > 1) {
    const currentLang = ctx.lang;
    const links = [];
    const u = ctx.req.url.toURL();
    for (const l of allLangs) {
      if (l === currentLang) continue;
      u.searchParams.set("lang", l);
      links.push(html`<a style="color:inherit" href="${u.pathname + u.search}" lang="${l}" hreflang="${l}">${l}</a> `);
    }
    langHtml = html`<li><span class=-item style="padding:.375rem 1rem; text-align:right">${links}</span>`;
  }

  // Content conts
  const contentHtml = await Promise.all((await node.conts()).map((c) => c.html()));

  const pathHtml = await Promise.all([...await page.path()].filter(([id]) => id !== 1).map(([, p]) => node.cms.link(p)));

  return html`
  <div class=qgCMS id=container>
    <a id=logo href="${backendRoot ? await backendRoot.url() : "/"}" aria-label="Qino">
      ${icons.get(app) ?? "Qino"}
    </a>
    <nav id=nav aria-label=Backend>
      <ul>
        ${navHtml}
      </ul>
    </nav>
    <div id=toolbar class=u2-flex>
      <u2-breadcrumb>${pathHtml}</u2-breadcrumb>
      <!--input type=search id=search placeholder="Search..." style="width:100%; max-width:20rem; background:var(--color-light); border:0; border-radius: var(--radius);"-->
      <div style="margin-left:auto; display:flex; align-items:center; gap:.5rem">
        ${langHtml ? html`<nav aria-label=Languages><ul>${langHtml}</ul></nav>` : ""}
        <div shape=circle size=32>
          ${await avatar(ctx)}
        </div>
      </div>
    </div>
    <main id=content>
      ${contentHtml}
    </main>
  </div>`;
}

/** The user's image where user.image is installed and one is set, else the username. */
async function avatar(ctx: Ctx) {
  if (!ctx.user) return "Guest";
  const src = ctx.app.modules.linked("user.image") && await imageUrl(ctx.app, ctx.userId!, 80); // 2.5rem, retina
  const name = ctx.user.username;
  return src ? html`<img class=-avatar src="${src}" alt="${name}" title="${name}">` : name;
}

export const cms = {
  node: {
    access: 1, // groups use backend pages; changing them is for superusers
    css: ["pub/main.css"],
    render,
  },
};

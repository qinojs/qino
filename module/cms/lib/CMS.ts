import { Emitter, hee, html, getCtx, sql, tableRef, scopeCache } from "@qino/qino";

import { Node } from "./Node.ts";
import { cmsCtx } from "./CmsContext.ts";
import { cmsEvents } from "./CmsEvents.ts";
import { ADMIN } from "./access.ts";

import type { HtmlString, App, Module, Db, DbFile, DbText, Usr } from "@qino/qino";
import type { CmsEvents } from "./CmsEvents.ts";

// Per-app instances, set in the plugin's init, read by cms()/cms.get(). Not exported from mod.ts.
export const cmsInstances = new WeakMap<object, CMS>();

/** The app's cms instance. Throws when cms is not loaded. */
export function cms(app: App): CMS {
  const instance = cmsInstances.get(app);
  if (!instance) throw new Error('module "cms" is not loaded');
  return instance;
}

/** Undefined when cms is not loaded — for optional dependencies. */
cms.get = (app: App): CMS | undefined => cmsInstances.get(app);

export class CMS extends Emitter<CmsEvents> {
  static override events = cmsEvents;

  app: App;
  db: Db;

  #nodes = new Map<number, Promise<Node>>();
  #idsByUrl = new Map<string, number>(); // page url → id; hits only (misses are arbitrary urls)
  #layoutPages = new Map<string, Promise<Node>>();

  constructor(app: App) {
    super();
    this.app = app;
    this.db = app.db;
  }

  node(id = 0, vs?: Record<string, string | number>): Promise<Node> {
    const n = Number(id);
    id = Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : 0;
    const nodes = scopeCache(this.#nodes, "cms.nodes", () => new Map<number, Promise<Node>>());
    let node = nodes.get(id);
    if (!node) {
      node = new Node(this, id, vs).init().catch((e) => {
        if (nodes.get(id) === node) nodes.delete(id);
        throw e;
      });
      nodes.set(id, node);
    }
    return node;
  }

  clearCache(id?: number) {
    this.#layoutPages.clear();
    id === undefined ? (this.#nodes.clear(), this.#idsByUrl.clear()) : this.#nodes.delete(Number(id));
  }

  /** After any write to page_url. */
  clearUrlCache() {
    this.#idsByUrl.clear();
    this.db.afterCommit(() => this.#idsByUrl.clear()); // see Node.#clear
  }

  /** Slow: one query per call, not cached (only the Nodes are). For setup and links, not hot paths. */
  async #nodesBy(col: string, value: string) {
    const ret = new Map<number, Node>();
    for (const vs of await this.db.query`SELECT * FROM ${sql.id(tableRef("page"))} WHERE ${sql.id(col)} = ${value}`)
      ret.set(Number(vs.id), await this.node(vs.id, vs));
    return ret;
  }

  /** Slow, see #nodesBy. */
  nodesByModule(moduleName: string): Promise<Map<number, Node>> {
    return this.#nodesBy("module", moduleName);
  }

  /** Slow, see #nodesBy. */
  async nodeByModule(moduleName: string): Promise<Node | undefined> {
    return (await this.nodesByModule(moduleName)).values().next().value;
  }

  /** Slow, see #nodesBy. Names are only unique within a parent, hence the plural (nodeByName
    * returns the first). */
  nodesByName(name: string): Promise<Map<number, Node>> {
    return this.#nodesBy("name", name);
  }

  /** Slow, see #nodesBy. */
  async nodeByName(name: string): Promise<Node | undefined> {
    return (await this.nodesByName(name)).values().next().value;
  }

  /** The page at a path of names from the root, e.g. ["system", "not-found"]; undefined if there is
   *  none. Only finds: pages are made with `node.child(name)`. */
  async nodeByPath(path: string[]): Promise<Node | undefined> {
    let node: Node | undefined = await this.node(1);
    for (const name of path) node &&= (await node.children()).values().find((c) => c.vs.name === name);
    return node;
  }

  /** Global page of a layout module (below system/layout), created if missing */
  layoutPage(module: string): Promise<Node> {
    const pages = scopeCache(this.#layoutPages, "cms.layoutPages", () => new Map<string, Promise<Node>>());
    return pages.getOrInsertComputed(module, () => (async () => {
      const system = await (await this.node(1)).child("system", { access: 0, visible: false, searchable: false });
      const layouts = await system.child("layout", { access: 1, visible: false });
      let page = (await layouts.children({ module })).values().next().value;
      if (!page) {
        page = await layouts.createChild({ module, name: module, access: 1 });
        await page.title(this.app.languages.def, module);
      }
      return page;
    })().catch((e) => { pages.delete(module); throw e; }));
  }

  async nodeFromRequest(): Promise<Node> {
    const ctx = getCtx();
    const cmspid = ctx.req.query.cmspid;
    return this.node(cmspid ? Number(cmspid) : await this.#idByUrl(ctx.req.appPath));
  }

  async #idByUrl(url: string) {
    const ids = scopeCache(this.#idsByUrl, "cms.idsByUrl", () => new Map<string, number>());
    const id = ids.get(url) ?? (Number(await this.db.one`SELECT page_id FROM ${sql.id(tableRef("page_url"))} WHERE url = ${url}`) || 0);
    if (id) ids.set(url, id);
    return id;
  }

  getModules(): Record<string, Module> {
    return this.#modules("cms.cont.");
  }

  getLayouts(): Record<string, Module> {
    return this.#modules("cms.layout.");
  }

  /** What the user (none: a guest) may do with nodes of the module. The module's own `cms.node.access`
   *  is the default, `module:access` may change it. */
  async moduleAccess(module: string, user?: Usr | null): Promise<number> {
    const access = user?.superuser ? ADMIN : this.app.modules.get(module)?.plugin.cms?.node?.access ?? ADMIN;
    return Number((await this.fire("module:access", { module, user: user ?? undefined, access })).access);
  }

  /** Linked modules only. */
  #modules(prefix: string) {
    const ret: Record<string, Module> = {};
    const mods = this.app.modules.linked().filter((mod) => mod.name.startsWith(prefix));
    for (const mod of mods.sort((a, b) => a.name.localeCompare(b.name))) ret[mod.name] = mod;
    return ret;
  }

  // deno-lint-ignore no-explicit-any
  async filter(pages: Map<number, Node>, filter: any): Promise<Map<number, Node>> {
    const parts = Array.isArray(filter) ? filter : [filter];
    const navi = parts.includes("navi"), access = parts.includes("access"), readable = parts.includes("readable");
    filter = Object.assign({}, ...parts.filter((part) => part && typeof part === "object"));
    const type = filter.type ?? "p";
    const modules = filter.module && (Array.isArray(filter.module) ? filter.module : [filter.module]);
    const kept = await Promise.all([...pages].map(async ([id, c]) => {
      const vs = c.vs;
      if (type && type !== "*" && vs.type !== type) return;
      if (filter.visible !== undefined && !!vs.visible !== !!filter.visible) return;
      if (modules && !modules.includes(vs.module)) return;
      if (navi && !vs.visible) return;
      if (filter.access !== undefined && (await c.access()) < filter.access) return;
      if (access && !(await c.access())) return;
      if ((navi || readable) && !(await c.isReadable())) return;
      if (navi && !(await (await c.title()).string() || await c.edit())) return;
      return [id, c] as const;
    }));
    return new Map(kept.filter((e) => e != null));
  }

  /** Hidden fields addressing `node`, for a JS-free `<form method=post>`. */
  formFields(node: Node | number): HtmlString {
    return html.raw(
      `<input type=hidden name=qcms-node value=${Number(node)}>` +
      `<input type=hidden name=csrfToken value="${hee(getCtx().csrfToken)}">`,
    );
  }

  /** The child of this node asked for by its own address, if any. */
  requestedChild(node: Node): Node | undefined {
    const asked = cmsCtx(getCtx()).requestedNode;
    return asked?.vs.type === "c" && Number(asked.vs.basis) === node.id ? asked : undefined;
  }

  async link(node: Node | number, title?: HtmlString | string): Promise<HtmlString> {
    const page = await this.node(Number(node));
    const [attrs, raw] = await Promise.all([this.linkAttributes(page), title ?? page.showTitle()]);
    return html`<a${html.raw(attrsHtml(attrs))}>${title !== undefined ? raw : html.raw(String(raw))}</a>`;
  }

  async linkAttributes(node: Node | number): Promise<Record<string, string>> {
    const ctx = getCtx();
    const page = await this.node(Number(node));
    const access = await page.access(); // first: url() and edit() reuse the cached level
    const mainNode = cmsCtx(ctx).mainNode || await this.nodeFromRequest();
    const [href, urls, inside, online, edit] = await Promise.all([
      page.url(), page.urls(), mainNode.in(page), page.isOnline(), page.edit(),
    ]);
    const target = urls.get(ctx.lang)?.target;
    const attrs: Record<string, string> = {
      href,
      class: `cmsLink${page}${access?"":" noAccess"}${inside?" cmsInside":""}${!online?" cmsOffline":""}`,
    };
    if (edit) attrs.cmstxt = String((await page.title())?.id ?? "");
    if (mainNode === page) attrs["aria-current"] = "page";
    if (target) attrs.target = target;
    return attrs;
  }

  // deno-lint-ignore no-explicit-any
  async url(pidOrUrl?: string, ret: Record<string, any> = {}): Promise<string | undefined> {
    if (!(pidOrUrl = pidOrUrl?.trim())) return;
    ret.target = "_blank";
    if (/^\d+$/.test(pidOrUrl)) {
      const page = await this.node(Number(pidOrUrl));
      if (page.exists()) {
        ret.target = "_self";
        ret.node = page;
        return page.url();
      }
      return;
    }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(pidOrUrl)) return "http://" + pidOrUrl;
    if (!/^(https?|mailto|tel):/i.test(pidOrUrl)) return; // drop javascript:/data: etc.
    return pidOrUrl;
  }

  // deno-lint-ignore no-explicit-any
  async text(pid: Node | number, name: string, options: Record<string, any> = {}): Promise<HtmlString | string> {
    const node = await this.node(Number(pid));
    const textObj = name === "title" ? await node.title() : await node.text(name);
    const tag = options.tag ?? "div";
    const edit = await node.edit();
    options.contenteditable ??= edit;
    if (edit) options["cmstxt-placeholder"] ||= name;
    if (options.contenteditable || tag === "input" || tag === "textarea") options.cmstxt = textObj.id;
    if (options.initial !== undefined && await textObj.string() === "") {
      if (typeof options.initial === "object" && !Array.isArray(options.initial)) {
        for (const l of this.app.languages.all) {
          const lt = textObj.lang(l);
          if (await lt.get() === "") await lt.set(options.initial[l] ?? "");
        }
      } else {
        await textObj.lang(this.app.languages.def).set(options.initial);
      }
    }

    const shown = name === "title" ? await node.showTitle() : await node.showText(name);
    let text = String(shown);

    // if (shown.lang && shown.lang !== getCtx().lang && !("lang" in options)) {
    //     options.lang = shown.lang;
    // }

    if (options.if && !edit && !shown.plain()) return "";
    delete options.if;
    delete options.tag;
    delete options.initial;
    if (tag === "textarea") delete options.contenteditable;
    if (tag === "input") { delete options.contenteditable; options.value = text; text = ""; }
    return html.raw(`<${tag}${attrsHtml(options)}>${text}</${tag}>`);
  }

  async fileLang(node: Node, name: string, lang?: string): Promise<DbFile | undefined> {
    lang ||= getCtx().lang;
    const langs = this.app.languages.all;
    // create all language entries — the lookup below returns early and would skip the rest
    for (const l of langs) await node.file(name + " " + l);
    for (const l of [lang, ...langs.filter((l) => l !== lang)]) {
      const f = await node.file(name + " " + l);
      if (await f.exists()) return f;
    }
  }

  /** File `use` (e.g. "share"), else "image", then the first attached image if requested.
   *  Reads only, creates no placeholders — a module that wants these uploaded provides them. */
  async image(node: Node, { use, orFirst }: { use?: string; orFirst?: boolean } = {}): Promise<DbFile | undefined> {
    const files = await node.files();
    const image = [use ? files.get(use) : undefined, files.get("image")].find((f) => f?.mime.startsWith("image/"));
    if (image || !orFirst) return image;
    return files.values().find((f) => f.mime.startsWith("image/"));
  }

  async parentFile(node: Node, name: string): Promise<DbFile | undefined> {
    for (let n: Node | undefined = node; n; n = await n.parent()) {
      const file = await n.hasFile(name);
      if (file) return file;
    }
  }

  async parentText(node: Node, name: string): Promise<DbText | undefined> {
    for (let n: Node | undefined = node; n; n = await n.parent()) {
      const text = (await n.texts()).get(name);
      if (text) return text;
    }
  }

}

function attrsHtml(attrs: Record<string, unknown>) {
  let s = "";
  for (const k in attrs)
    if (attrs[k] !== false) s += attrs[k] === true ? ` ${k}` : ` ${k}="${hee(attrs[k])}"`;
  return s;
}

import { html, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

// Filter dates arrive as unix seconds (converted in the browser, where the TZ is
// known); fall back to parsing a raw datetime string for direct API calls.
export const toUnix = (v: string): number => {
  if (/^\d+$/.test(v)) return Number(v);
  const ms = Date.parse(v);
  return isNaN(ms) ? 0 : Math.floor(ms / 1000);
};

export async function checkInstalled(app: App): Promise<Node | undefined> {
  const cm = cms(app);
  let node = await cm.nodeByModule("cms.backend");
  if (!node) {
    const root = await cm.node(1);
    const page = await root.child("backend", {
      module: "cms.layout.backend",
      access: 0,
      offline: 0,
      visible: false,
      searchable: false,
      sort: 20,
    });
    for (const grp of [1, 2, 3]) await page.changeGroup(grp, 0);
    await (await page.cont("1")).set("module", "cms.backend");
    await page.settings.childXML("<page visible=1></page>");
    node = await cm.nodeByModule("cms.backend");
  }
  return node?.page();
}

export async function install(app: App, module: string, titles?: Record<string, string>): Promise<Node | undefined> {
  const cm = cms(app);

  await checkInstalled(app);
  const m = module.match(/^cms\.backend\.(.+)/);
  if (!m) return;
  const parts = m[1].split(".");
  let parentModule = "cms.backend";
  for (const part of parts) {
    const mod = parentModule + "." + part;
    const existing = await cm.nodeByModule(mod);
    if (!existing) {
      const parent = await (await cm.nodeByModule(parentModule))?.page();
      if (parent) {
        const cont = await (await parent.createChild({
          module: "cms.layout.backend",
          access: 0,
          offline: 0,
          visible: true,
        })).cont("1");
        await cont.set("module", mod);
      }
    }
    parentModule = mod;
  }
  const p = await (await cm.nodeByModule(module))?.page();
  if (p && titles) for (const [lang, text] of Object.entries(titles)) await p.title(lang, text);
  return p;
}

const parentOf = (module: string) => module.slice(0, module.lastIndexOf("."));

/** Take over the pages of a renamed module and retire it; call before install(). A page still where
 *  the old name put it moves where the new one says, one placed by hand stays. A sub-page's module
 *  must depend on its parent's, so the parent is taken over first. */
export async function takeOver(app: App, old: string, module: string): Promise<void> {
  const cm = cms(app);
  const from = await (await cm.nodeByModule(parentOf(old)))?.page();
  const to = parentOf(module);
  for (const node of (await cm.nodesByModule(old)).values()) {
    await node.set("module", module);
    const page = await node.page();
    if (!from || (await page.parent())?.id !== from.id) continue;
    await (await (await cm.nodeByModule(to))?.page() ?? await install(app, to))?.insertBefore(page);
  }
  await app.modules.uninstall(old).catch(() => {});
}

/** What a backend page shows in detail: `?id=` (a part reload passes it in `vars`), a positive
 *  integer; undefined shows its list. Every detail page is opened this way. */
export function id(url: URL, vars: Record<string, unknown> = {}): number | undefined {
  const id = Number(vars.id ?? url.searchParams.get("id"));
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** Add query params to an app-relative page url ("" stays ""). */
export function toUrl(url: string, params: Record<string, unknown> = {}): string {
  if (!url) return "";
  const u = new URL(url, "http://-");
  for (const [key, value] of Object.entries(params)) u.searchParams.set(key, String(value));
  return u.pathname + u.search;
}

/** Hidden fields carrying the query of `url` through a GET form: submitting replaces the query, and
 *  with it the `cmspid` and `lang` a page is addressed by in edit mode. */
export function toFields(url: string): HtmlString {
  return html.join([...new URL(url, "http://-").searchParams].map(([name, value]) => html`<input type=hidden name="${name}" value="${value}">`));
}

/** Link to another backend module's page: `link({ id })` → "/path?id=…". "" if the page is missing
 *  or not accessible (callers then show plain text). */
export async function toModuleUrl(node: Node, module: string): Promise<(params?: Record<string, unknown>) => string> {
  const page = await (await node.cms.nodeByModule(module))?.page();
  const url = page && await page.access() ? await page.url() : "";
  return (params) => toUrl(url, params);
}

/** Remove the backend page install() created. Pages with sub-pages stay (they belong to other
 *  installed modules). */
export async function uninstall(app: App, module: string): Promise<void> {
  const cm = cms(app);
  const page = await (await cm.nodeByModule(module))?.page();
  if (!page || (await page.children()).size) return;
  await (await page.parent())?.removeChild(page);
}

/** A logged/reported URL as link — only http(s), since clients can send anything (e.g. `javascript:`). */
export function link(url: unknown): HtmlString {
  return /^https?:\/\//i.test(String(url ?? "")) ? html`<a href="${url}" target=_blank>${url}</a>` : html`${url}`;
}

/** Deterministic color for any value, to tell clients, IPs, users … apart at a glance. */
export function uniqueColor(v: unknown): string {
  const s = String(v ?? "");
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  // murmur3 finalizer: any change yields an unrelated hue (2345 and 2346 must not look alike)
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return `hsl(${(h >>> 0) % 360} 55% 45%)`;
}

/** Freshness color for a unix time: green → orange (2 min) → text color (10 min), "" when older. */
export function ageColor(time: unknown, now = unixTime()): string {
  const min = Math.max(0, now - Number(time)) / 60;
  if (!(min < 10)) return "";
  const pct = (f: number) => Math.round(f * 100);
  return min < 2
    ? `color-mix(in oklch, var(--orange) ${pct(min / 2)}%, var(--green))`
    : `color-mix(in oklch, currentColor ${pct((min - 2) / 8)}%, var(--orange))`;
}

/** A value in its own color, the same everywhere, to find it again at a glance. */
export const colored = (value: unknown): HtmlString => html`<span style="color:${uniqueColor(value)}">${value}</span>`;

/** A unix time in its freshness color, "–" without one. */
export const time = (value: unknown): HtmlString | string =>
  value ? html`<span style="color:${ageColor(value)}; white-space:nowrap">${u2.el.time(value, { narrow: true })}</span>` : "–";

// Linked breadcrumb from the tree root down to a node (a page or a content
// within it). Contents usually have no title, so fall back to their (shortened)
// module name, then the id.
export async function breadcrumb(host: Node, nodeId: number): Promise<HtmlString> {
  const node = await host.cms.node(nodeId);
  const nodes = [...(await node.path()).values()].filter((n) => n.id !== 1); // drop system root
  // the containing page is the deepest type='p' node; contents hang below it → show it in bold
  const pageIdx = nodes.findLastIndex((n) => n.vs.type === "p");
  const crumbs = await Promise.all(nodes.map(async (n, i) => {
    const title = (await (await n.title()).string()).trim() || String(n.vs.module ?? "").replace(/^cms\.\w+\./, "") || `#${n.id}`;
    const url = await n.url().catch(() => ""); // no url (e.g. detached)
    return html`<a href="${url}">${i === pageIdx ? html`<b>${title}</b>` : title}</a>`;
  }));
  if (!crumbs.length) crumbs.push(html`<span>#${nodeId}</span>`);
  return html.join(crumbs, " <span class=-sep>›</span> ");
}

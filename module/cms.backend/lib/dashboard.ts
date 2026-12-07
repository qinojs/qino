import { html } from "@qino/qino";

import type { HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

// Renders the backendDashboardWidget of every visible child page as a card.
// Shared by the backend dashboard and the grouping pages (e.g. superuser).
export async function renderDashboard(node: Node): Promise<HtmlString> {
  const page = await node.page();
  const widgets = (await Promise.all([...(await page.children()).values()].map(async (child) => {
    if (!child.vs.visible || !(await child.access())) return; // only visible pages the user may see
    const widget = (await child.conts())[0]?.module?.plugin.backendDashboardWidget;
    if (typeof widget !== "function") return;
    try {
      const body = await widget(node.app, child); // child = the widget's own backend page, for deep links
      return body ? card(child, body) : undefined;
    } catch (e) { console.error(e); }
  }))).filter(Boolean);

  const widgetsHtml = widgets.length
    ? html.join(widgets, "\n")
    : html`<div class=u2-card><div class=-body style="color:#999">No widgets available.</div></div>`;

  return html`<div class=u2-flex>${widgetsHtml}</div>`;
}

/** A widget as card, headed by a link to the module's backend page — named after it, or as the widget
 *  says. Widget bodies are trusted markup from the module itself. */
async function card(page: Node, body: unknown, title?: unknown): Promise<HtmlString> {
  const [url, head] = await Promise.all([page.url(), title ?? Promise.resolve(page.title()).then((t) => t.string())]);
  return html`<div class=u2-card><a class=-head href="${url}">${head}</a>${html.raw(body)}</div>`;
}

/**
 * Cards for one row of `table` (a user, a group, a product …) from every module whose plugin exports
 * `backendRowWidget[table](app, id, page)`, which returns the card's body, or `{ title, body }` where the
 * page's name does not fit the one row (a page "Users", a card "Login"). A module adds its card only where the viewer may see its
 * backend page: what the card shows, that page shows anyway. An empty result adds no card, and the
 * page's own module none: the page shows the row in full already.
 */
export async function renderRowWidgets(node: Node, table: string, id: unknown): Promise<HtmlString> {
  const cards = (await Promise.all(node.app.modules.linked().map(async (mod) => {
    if (mod.name === node.vs.module) return;
    const widget = mod.plugin.backendRowWidget?.[table];
    if (typeof widget !== "function") return;
    const page = await (await node.cms.nodeByModule(mod.name))?.page();
    if (!page || !(await page.access())) return;
    try {
      const out = await widget(node.app, id, page);
      const { title, body } = out && typeof out === "object" && "body" in out ? out : { title: undefined, body: out };
      return body ? card(page, body, title) : undefined;
    } catch (e) { console.error(e); }
  }))).filter(Boolean);
  return html.join(cards, "\n");
}

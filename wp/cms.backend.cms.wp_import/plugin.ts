import { AccessError, html } from "@qino/qino";
import { WRITE } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import { importWxr } from "../wp.import/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "WordPress Import / Export", de: "WordPress Import / Export" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const t = node.app.t.in(name);
  let notice = "";
  let missingPages: number[] = [];
  let missingMedia: number[] = [];
  let missingUsers: number[] = [];
  let unknownShortcodes: { pageId: number; title: string; shortcodes: string[] }[] = [];
  let skippedWidgets: { pageId: number; title: string; widgets: string[] }[] = [];
  let skippedPostTypes: { type: string; count: number }[] = [];
  let skippedMenuItems: { title: string; type: string }[] = [];
  let lockedPages: { pageId: number; title: string }[] = [];
  let accessConflicts: { pageId: number; title: string; reason: string }[] = [];
  let unrewrittenMedia: { pageId: number; title: string; urls: string[] }[] = [];
  let untranslatedMedia: { pageId: number; title: string; lang: string; attachments: number[] }[] = [];
  let unconfiguredLangs: string[] = [];
  let customTaxClasses: string[] = [];
  if (vars.run_import && typeof vars.xml === "string" && vars.xml.trim()) {
    const parent = await node.cms.node(Number(vars.parent_id) || 1);
    if (!parent.exists() || await parent.access(ctx.user) < WRITE) throw new AccessError();
    if (vars.replace_site && await (await node.cms.node(1)).access(ctx.user) < WRITE) throw new AccessError();
    const res = await importWxr(node.app, vars.xml, {
      parentPageId: parent.id,
      lang: String(vars.lang || ctx.lang),
      downloadMedia: !!vars.download_media,
      replaceSite: !!vars.replace_site,
      layout: vars.use_wp_layout ? "cms.layout.wp.1" : "",
      productCategoryBase: typeof vars.product_category_base === "string" ? vars.product_category_base : "",
      userMapping: ctx.user?.superuser ? Object.fromEntries(Object.entries(vars)
        .filter(([key]) => /^acf_user_[1-9]\d*$/.test(key)).map(([key, value]) => [key.slice("acf_user_".length), String(value)])) : {},
    });
    missingPages = res.missingPages;
    missingMedia = res.missingMedia;
    missingUsers = res.missingUsers;
    unknownShortcodes = res.unknownShortcodes;
    skippedWidgets = res.skippedWidgets;
    skippedPostTypes = res.skippedPostTypes;
    skippedMenuItems = res.skippedMenuItems;
    lockedPages = res.lockedPages;
    accessConflicts = res.accessConflicts;
    unrewrittenMedia = res.unrewrittenMedia;
    untranslatedMedia = res.untranslatedMedia;
    unconfiguredLangs = res.unconfiguredLangs;
    customTaxClasses = res.customTaxClasses;
    notice = await t`Imported: ${res.imported} page(s), ${res.products} product(s), ${res.terms} term link(s), ${res.comments} comment(s), ${res.media} media file(s).`;
  }

  const cm = node.cms;
  const blogNode = await cm.nodeByModule("cms.cont.wp.blog").catch(() => undefined);
  const defaultParentId = blogNode ? (await blogNode.page()).id : 1;

  // Top-level site pages for clean parent selection
  const root = await cm.node(1);
  const topPages = [{ id: 1, title: "Root (Home)" }];
  for (const child of (await root.children({ type: "p" })).values()) {
    const cname = String(child.vs.name ?? "");
    if (cname === "backend" || cname === "system") continue;
    const title = (await child.showTitle()).plain() || cname || `#${child.id}`;
    topPages.push({ id: child.id, title });
  }

  const langs = node.app.languages.all;

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -main">
      <div class=-head>${t`Import WordPress WXR (XML)`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      ${missingPages.length ? html.async`<u2-alert open variant=warning>${t`Skipped ACF links to WordPress IDs missing from the import`} · ${missingPages.join(", ")}</u2-alert>` : ""}
      ${missingMedia.length ? html.async`<u2-alert open variant=warning>${t`Skipped ACF media references to attachments that were not imported`} · ${missingMedia.join(", ")}</u2-alert>` : ""}
      ${missingUsers.length ? html.async`<u2-alert open variant=warning>${t`Skipped ACF user references without an active Qino account mapping`} · ${missingUsers.join(", ")}</u2-alert>` : ""}
      ${unknownShortcodes.length ? html.async`<u2-alert open variant=warning>${t`Unknown shortcodes hidden for visitors (editable in editor)`}: ${unknownShortcodes.map((entry) => `${entry.title} (${entry.shortcodes.join(", ")})`).join("; ")}</u2-alert>` : ""}
      ${skippedWidgets.length ? html.async`<u2-alert open variant=warning>${t`Skipped unsupported Elementor widgets`}: ${skippedWidgets.map((entry) => `${entry.title} (${entry.widgets.join(", ")})`).join("; ")}</u2-alert>` : ""}
      ${skippedPostTypes.length ? html.async`<u2-alert open variant=warning>${t`Skipped unregistered custom post types (import ACF definitions first if needed)`}: ${skippedPostTypes.map((entry) => `${entry.type} (${entry.count})`).join(", ")}</u2-alert>` : ""}
      ${skippedMenuItems.length ? html.async`<u2-alert open variant=warning>${t`Skipped non-page menu items`}: ${skippedMenuItems.map((entry) => `${entry.title} (${entry.type})`).join(", ")}</u2-alert>` : ""}
      ${lockedPages.length ? html.async`<u2-alert open variant=warning>${t`Password-protected pages imported as non-public drafts because wp.password is inactive`}: ${lockedPages.map((entry) => entry.title).join(", ")}</u2-alert>` : ""}
      ${accessConflicts.length ? html.async`<u2-alert open variant=warning>${t`Protected content or conflicting access levels`}: ${accessConflicts.map((entry) => `${entry.title} (${entry.reason})`).join("; ")}</u2-alert>` : ""}
      ${unrewrittenMedia.length ? html.async`<u2-alert open variant=warning>${t`Old media URLs could not be matched to imported attachments`}: ${unrewrittenMedia.map((entry) => `${entry.title} (${entry.urls.join(", ")})`).join("; ")}</u2-alert>` : ""}
      ${untranslatedMedia.length ? html.async`<u2-alert open variant=warning>${t`Shared media attachments without translations in page language`}: ${untranslatedMedia.map((entry) => `${entry.title} (${entry.lang.toUpperCase()}: #${entry.attachments.join(", #")})`).join("; ")}</u2-alert>` : ""}
      ${unconfiguredLangs.length ? html.async`<u2-alert open variant=warning>${t`Export contains languages not configured in Qino (not enabled automatically)`}: ${unconfiguredLangs.join(", ")}</u2-alert>` : ""}
      ${customTaxClasses.length ? html.async`<u2-alert open variant=warning>${t`Products use custom WooCommerce tax classes (WXR does not export tax rates; set per-product VAT in Shop)`}: ${customTaxClasses.join(", ")}</u2-alert>` : ""}
      <form method=post class=wp-form>${cm.formFields(node)}
        <div class=u2-grid style="--u2-Gap:.75rem">
          <label>${t`Import under page`}
            <select name=parent_id>
              ${topPages.map((p) => html`<option value="${p.id}"${p.id === defaultParentId ? " selected" : ""}>${p.title}${p.id === defaultParentId && p.id !== 1 ? " (Blog)" : ""}</option>`)}
            </select>
          </label>
          <label>${t`Target language`}
            <select name=lang>
              ${langs.map((l) => html`<option value="${l}"${l === ctx.lang ? " selected" : ""}>${l.toUpperCase()}</option>`)}
            </select>
          </label>
        </div>
        <label>${t`Upload .xml file`} <input type=file accept=".xml,text/xml,application/xml" data-wxr-file></label>
        <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=download_media value=1> ${t`Download & import media attachments`}</label>
        <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=replace_site value=1> ${t`Replace existing home page & menu`}</label>
        ${node.app.modules.linked("cms.layout.wp.1") ? html.async`<label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=use_wp_layout value=1> ${t`Use WordPress layout (cms.layout.wp.1)`}</label>` : ""}
        ${node.app.modules.get("cms.cont.shop.product") ? html.async`<label>${t`Old product category base`} <input type=text name=product_category_base placeholder="produkt-kategorie"></label>` : ""}
        <label>WXR XML <textarea name=xml rows=10 required placeholder="<rss>...</rss>"></textarea></label>
        ${ctx.user?.superuser && node.app.modules.get("wp.acf") ? html.async`<details><summary>${t`Map ACF users`}</summary><wp-wxr-users class=u2-stack data-duplicate="${t`This ID is already mapped.`}">
          <p>${t`Enter an existing Qino username for each WordPress user ID. Unmapped references are skipped. No accounts are created.`}</p>
          <div class=u2-stack></div>
          <template><div class=u2-flex>
            <label>${t`WordPress user ID`} <input type=number min=1 required></label>
            <label>${t`Qino username`} <input type=text autocomplete=off maxlength=191></label>
            <button type=button>${t`Remove`}</button>
          </div></template>
          <button type=button>${t`Add user mapping`}</button>
        </wp-wxr-users></details>` : ""}
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=run_import value=1>${t`Run Import`}</button></div>
      </form>
    </div>

    <div class="u2-card -side">
      <div class=-head>${t`Export Qino Pages`}</div>
      <div class=-body>
        <p><small>${t`Download all CMS pages, titles, URLs, and schedule timestamps as a portable JSON file.`}</small></p>
        <p><a href="${ctx.req.appUrl}api/wp.import/export" download="qino-pages.json"><button type=button>${t`Download JSON Export`}</button></a></p>
        ${node.app.modules.get("wp.acf") ? html.async`<p>${t`Import ACF definitions first. Exported pages with ACF values become drafts in WordPress.`}</p>
          <button type=button data-wxr-export>${t`Export ACF content (WXR)`}</button>` : ""}
      </div>
    </div>
  </div>`;
}

export const cms = { node: { access: 1, render, js: ["pub/main.js"] } };

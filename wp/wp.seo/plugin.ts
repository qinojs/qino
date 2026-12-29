import { hee } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";
import * as identity from "@qino/qino/identity";
import { jsonLd } from "@qino/qino/seo";

import type { App } from "@qino/qino";

export const settingsSchema = {
  properties: {
    robotsExtra: { type: "string", description: "Additional robots.txt directives (one per line)." },
    twitterSite: { type: "string", description: "Twitter/X handle for twitter:site (e.g. @example)." },
    twitterCreator: { type: "string", description: "Default Twitter/X handle for twitter:creator." },
    xDefaultLang: { type: "string", description: "Language code used for hreflang=\"x-default\" (defaults to first configured language)." },
    headHtml: { type: "string", description: "Trusted HTML injected into <head> on public pages (e.g. analytics, verification meta tags)." },
    customCss: { type: "string", description: "Global custom CSS injected on public pages." },
    customJs: { type: "string", description: "Global custom JS module code injected on public pages." },
  },
};

// Per-App cached search page ID (0 = none) to avoid querying nodeByModule on every page render.
const searchPageIds = new WeakMap<App, number>();

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  for (const ev of ["table:insert-after", "table:update-after", "table:delete-after"] as const)
    app.db.on(ev, (e) => { if (e.table.name === "page") searchPageIds.delete(app); }, { signal });

  // Custom robots.txt rules appended via seo:robots hook.
  app.on("seo:robots", async ({ lines }) => {
    const extra = String(await app.settings["wp.seo"].robotsExtra ?? "").trim();
    if (!extra) return;
    for (const line of extra.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) lines.push(trimmed);
    }
  }, { signal });

  // Canonical URL, full OpenGraph/Twitter metadata, x-default hreflang, and Organization/WebSite JSON-LD.
  cms(app).on("page:render-after", async ({ ctx }) => {
    const c = cmsCtx(ctx);
    const page = await c.mainNode.page();
    if (!page.exists() || !page.vs.searchable) return;

    const doc = ctx.res.html;
    // Complete OpenGraph & Twitter Card tags (reuses Qino's real identity schema).
    const ident = app.settings.identity, seoSet = app.settings["wp.seo"];
    const [root, seoUrl, portalName, orgNameRaw, emailRaw, phoneRaw, logoFile, twSiteRaw, twCreatorRaw] = await Promise.all([
      app.url().catch(() => ctx.req.url.origin + ctx.req.appUrl),
      c.requestedNode.urlSeo(ctx.lang),
      ident.name,
      ident.organization.name,
      ident.contact.email,
      ident.contact.telephone,
      identity.file(app, "logo").catch(() => undefined),
      seoSet.twitterSite,
      seoSet.twitterCreator,
    ]);
    const pageUrl = root + seoUrl;

    // Self-referencing canonical unless a module (e.g. cms.seo, blog pagination) already emitted one.
    if (!/rel=["']?canonical["']?/i.test(doc.head) && !Object.values(doc.link).some((l) => l.rel === "canonical")) {
      doc.head += `<link rel="canonical" href="${hee(pageUrl)}">\n`;
    }
    const siteName = String(portalName || orgNameRaw || "").trim();
    doc.meta["og:url"] ||= pageUrl;
    doc.meta["og:type"] ||= "website";
    doc.meta["og:locale"] ||= ctx.lang;
    if (siteName) doc.meta["og:site_name"] ||= siteName;

    const twSite = String(twSiteRaw ?? "").trim();
    const twCreator = String(twCreatorRaw ?? "").trim();
    if (twSite) doc.meta["twitter:site"] ||= twSite;
    if (twCreator) doc.meta["twitter:creator"] ||= twCreator;

    // x-default hreflang when multiple languages are active.
    const langs = app.languages.all;
    if (langs.length > 1) {
      const defLang = String(await seoSet.xDefaultLang ?? "").trim() || langs[0];
      if (langs.includes(defLang) && !/hreflang=["']?x-default["']?/i.test(doc.head)) {
        const defUrl = root + await c.requestedNode.urlSeo(defLang);
        doc.head += `<link rel="alternate" hreflang="x-default" href="${hee(defUrl)}">\n`;
      }
    }

    // Site-wide Organization & WebSite JSON-LD from Qino identity settings.
    const orgName = String(orgNameRaw || portalName || "").trim();
    if (orgName && !doc.head.includes('"@type":"Organization"')) {
      const email = String(emailRaw ?? "").trim();
      const phone = String(phoneRaw ?? "").trim();
      const org: Record<string, unknown> = { "@type": "Organization", name: orgName, url: root };
      if (email) org.email = email;
      if (phone) org.telephone = phone;
      if (logoFile) org.logo = new URL(await logoFile.url(), root).href;
      jsonLd(ctx, org);

      const website: Record<string, unknown> = { "@type": "WebSite", name: siteName || orgName, url: root };
      let searchId = searchPageIds.get(app);
      if (searchId === undefined) {
        const searchNode = await cms(app).nodeByModule("cms.cont.search").catch(() => undefined);
        searchId = searchNode ? (await searchNode.page()).id : 0;
        searchPageIds.set(app, searchId);
      }
      if (searchId) {
        const searchPage = await cms(app).node(searchId);
        if (searchPage.exists()) {
          const searchUrl = root + await searchPage.urlSeo(ctx.lang);
          website.potentialAction = {
            "@type": "SearchAction",
            target: `${searchUrl}?cms_search={search_term_string}`,
            "query-input": "required name=search_term_string",
          };
        }
      }
      jsonLd(ctx, website);
    }
  }, { signal });

  // Inject custom <head> HTML, global CSS, and global JS on public frontend pages (skip backend).
  app.on("html-ready", async ({ ctx }) => {
    const c = cmsCtx(ctx);
    if (c.editmode || !c.mainNode || c.mainNode.vs.module === "cms.layout.backend") return;
    const seoSet = app.settings["wp.seo"];
    const [headHtml, customCss, customJs] = await Promise.all([
      seoSet.headHtml,
      seoSet.customCss,
      seoSet.customJs,
    ]);
    if (headHtml) ctx.res.html.head += String(headHtml) + "\n";
    if (customCss) ctx.res.html.inlineStyles.add(String(customCss));
    if (customJs) ctx.res.html.inlineScripts.set(String(customJs));
  }, { signal });
}

import { hee, sys } from "@qino/qino";
import { cms, cmsCtx, hasOwnUrl } from "@qino/qino/cms";
import { isValidIndexNowKey, notifyIndexNow } from "@qino/qino/seo";

import { imageUrl, text } from "./mod.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const INDEXNOW_DEBOUNCE_MS = 5_000;

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Tags for shared links, canonical URL, hreflang alternates and noindex on non-searchable pages.
  cms(app).on("page:render-after", async ({ ctx }) => {
    const html = ctx.res.html, meta = html.meta, c = cmsCtx(ctx);
    const page = await c.mainNode.page();
    const [file, title, desc, isPublic, isOnline, ownUrl] = await Promise.all([
      page.cms.image(page, { use: "share" }),
      text(page, "_share_title"),
      text(page, "_share_description"),
      page.isPublic(),
      page.isOnline(),
      hasOwnUrl(c.mainNode),
    ]);
    meta["og:title"] = title || meta["og:title"] || html.title;
    meta["og:description"] = desc || meta["og:description"] || meta.description;
    // the size the platforms show (1.91:1)
    if (file) meta["og:image"] = ctx.req.url.origin + await imageUrl(file, 1200, 630);
    meta["twitter:card"] = meta["og:image"] ? "summary_large_image" : "summary";
    if (!page.vs.searchable && !meta.robots) meta.robots = "noindex, follow";

    if (isPublic && isOnline && page.vs.searchable) {
      const target = ownUrl ? c.mainNode : page;
      const base = ctx.req.url.origin + ctx.req.appUrl;
      const hasCanonical = Object.values(html.link).some((l) => l.rel === "canonical") || /rel="?canonical\b/.test(html.head);
      const langs = app.languages.all;
      if (langs.length > 1) {
        // what the page itself declared moves to the head: `link` is keyed by url, the canonical has the same one
        const declared = Object.entries(html.link).filter(([, l]) => l.rel === "alternate" && l.hreflang);
        for (const [url] of declared) delete html.link[url];
        const urls = declared.length
          ? declared.map(([url, l]) => [String(l.hreflang), url] as const)
          : await Promise.all(langs.map(async (lang) => [lang, base + await target.urlSeo(lang)] as const));
        if (!hasCanonical) {
          const current = urls.find(([lang]) => lang === ctx.lang)?.[1] ?? urls[0][1];
          html.link[current] ??= { rel: "canonical" };
        }
        for (const [lang, href] of urls) {
          html.head += `<link rel=alternate hreflang="${hee(lang)}" href="${hee(href)}">\n`;
        }
        html.head += `<link rel=alternate hreflang=x-default href="${hee(urls[0][1])}">\n`;
      } else if (!hasCanonical) {
        html.link[base + await target.urlSeo(ctx.lang)] ??= { rel: "canonical" };
      }
    }

    if (c.editmode && !ctx.req.query.cms_noFrontend)
      html.scripts.add(ctx.req.moduleUrl + "cms.seo/pub/init.mjs");
  }, { signal });

  // Public pages for the sitemap; non-public or offline subtrees are skipped.
  // lastmod: latest change of the page or its contents.
  app.on("seo:sitemap", async ({ ctx, base, urls }) => {
    const changed = new Map<number, number>();
    for (const row of await app.db.query`SELECT nc.page_id, MAX(l.time) AS time
      FROM node_changed nc JOIN log l ON l.id = nc.log_id GROUP BY nc.page_id`)
      changed.set(Number(row.page_id), Number(row.time));
    const langs = app.languages.all;
    const addresses = (n: Node) =>
      Promise.all(langs.map(async (lang) => [lang, base + await n.urlSeo(lang)])).then(Object.fromEntries);
    // the page's own contents, not those of the pages below it: they come with their own page
    const conts = async (node: Node): Promise<Node[]> =>
      (await Promise.all([...(await node.children({ type: "c" })).values()].map(async (c) => [c, ...await conts(c)]))).flat();
    const walk = async (node: Node) => {
      for (const page of (await node.children({ type: "p" })).values()) {
        if (!await page.isPublic() || !await page.isOnline()) continue;
        if (page.vs.searchable) {
          const file = await page.cms.image(page, { use: "share" });
          urls.push({ url: await addresses(page), lastmod: changed.get(page.id), image: file && ctx.req.url.origin + await file.url() });
          for (const cont of await conts(page)) {
            if (await hasOwnUrl(cont) && await cont.isPublic() && await cont.isOnline()) urls.push({ url: await addresses(cont), lastmod: changed.get(page.id) });
          }
        }
        await walk(page);
      }
    };
    await walk(await cms(app).node(1));
  }, { signal });

  // Append public CMS pages to /llms.txt when the site opted in and hasn't written a manual "## Pages" section.
  app.on("seo:llms", async ({ ctx, base, lines }) => {
    if (!lines.length || lines.some((l: string) => /^##\s+Pages\b/m.test(l))) return;
    const lang = ctx.lang || app.languages.def;
    const entries: string[] = [];
    const walk = async (node: Node) => {
      for (const page of (await node.children({ type: "p" })).values()) {
        if (!await page.isPublic() || !await page.isOnline()) continue;
        if (page.vs.searchable) {
          const [title, desc, url] = await Promise.all([
            text(page, "_title").then((v) => v || page.title(lang)),
            text(page, "_description"),
            page.urlSeo(lang),
          ]);
          const label = title || url || "/";
          entries.push(`- [${label}](${base}${url})${desc ? `: ${desc}` : ""}`);
        }
        await walk(page);
      }
    };
    await walk(await cms(app).node(1));
    if (entries.length) lines.push("## Pages\n" + entries.join("\n"));
  }, { signal });

  // Background IndexNow ping when public, searchable CMS pages change.
  const pending = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  signal.addEventListener("abort", () => { if (timer) clearTimeout(timer); });

  const flushIndexNow = async () => {
    timer = undefined;
    const ids = [...pending];
    pending.clear();
    if (!ids.length) return;
    const [key, blocked, base] = await Promise.all([
      app.settings.seo.indexnow,
      app.settings.seo.blockIndexing,
      app.url().catch(() => ""),
    ]);
    if (blocked || !base || !isValidIndexNowKey(String(key ?? "").trim())) return;

    const urls: string[] = [];
    const langs = app.languages.all;
    for (const id of ids) {
      const page = await cms(app).node(id).catch(() => undefined);
      if (!page || page.vs.type !== "p" || !page.vs.searchable) continue;
      if (!await page.isPublic() || !await page.isOnline()) continue;
      for (const lang of langs) urls.push(base + await page.urlSeo(lang));
    }
    if (urls.length) await notifyIndexNow(app, urls).catch(() => {});
  };

  app.db.on("table:insert-after", ({ table, data }) => {
    if (table.name !== "node_changed") return;
    const pageId = Number(data.page_id);
    if (!pageId) return;
    pending.add(pageId);
    if (!timer) {
      timer = setTimeout(() => { flushIndexNow().catch(() => {}); }, INDEXNOW_DEBOUNCE_MS);
      sys.unrefTimer(timer);
    }
  }, { signal });
}

import { Access, html, isTrustedOrigin, pwVerify, Redirect, s, safeEqual } from "@qino/qino";
import { cms, hasOwnUrl } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import { clearPasswordCache, isPasswordOpen, protectedPageVersions, setPagePassword } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

async function protectedUrls(app: App, base: string): Promise<Set<string>> {
  const versions = await protectedPageVersions(app);
  if (!versions.size) return new Set();
  const cm = cms(app), langs = app.languages.all, out = new Set<string>();
  const addNode = async (n: Node) => {
    for (const lang of langs) out.add(base + await n.urlSeo(lang));
  };
  const walkConts = async (n: Node): Promise<void> => {
    for (const c of (await n.children({ type: "c" })).values()) {
      if (await hasOwnUrl(c)) await addNode(c);
      await walkConts(c);
    }
  };
  for (const pageId of versions.keys()) {
    const page = await cm.node(pageId);
    if (!page.exists()) continue;
    await addNode(page);
    await walkConts(page);
  }
  return out;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  for (const ev of ["table:insert-after", "table:update-after", "table:delete-after"] as const)
    app.db.on(ev, (e) => { if (e.table.name === "wp_page_password") clearPasswordCache(app); }, { signal });

  // Single visitor access gate: pages and content blocks inherit the password decision through normal CMS access.
  cms(app).on("node:access", async (e) => {
    if (e.access !== 1) return;
    if (!await isPasswordOpen(app, (await e.node.page()).id)) e.access = 0;
  }, { signal });

  // Never list password-protected pages in global cached sitemaps or llms.txt.
  app.on("seo:sitemap", async ({ base, urls }) => {
    const blocked = await protectedUrls(app, base);
    if (!blocked.size) return;
    for (let i = urls.length - 1; i >= 0; i--) {
      const u = typeof urls[i] === "string" ? urls[i] : urls[i].url;
      if (typeof u === "string" ? blocked.has(u) : Object.values(u as Record<string, string>).some((v) => blocked.has(v))) urls.splice(i, 1);
    }
  }, { signal });

  app.on("seo:llms", async ({ base, lines }) => {
    const blocked = await protectedUrls(app, base);
    if (!blocked.size) return;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith("## Pages\n")) continue;
      lines[i] = String(lines[i]).split("\n").filter((line: string) => ![...blocked].some((u) => line.includes(`(${u})`))).join("\n");
    }
  }, { signal });

  app.on("route", async ({ ctx }) => {
    const path = ctx.req.appPath;
    if (path.startsWith("api/") || path.startsWith("dbFile/")) return;

    const versions = await protectedPageVersions(app);
    if (!versions.size) return;

    const node = await cms(app).nodeFromRequest();
    if (!node.exists()) return;
    const page = await node.page();
    const version = versions.get(page.id);
    if (!version) return;

    // Editors/admins and sessions unlocked for the current password version pass through.
    if (await isPasswordOpen(app, page.id, ctx) || await page.access() >= 2) return;
    if (!ctx.user && !await page.isPublic() && !ctx.req.query.wp_preview) return;

    const lock = await app.db.row`SELECT password_hash, hint FROM wp_page_password WHERE page_id = ${page.id}`;
    if (!lock) return;

    const t = app.t.in("wp.password");
    let error = "";
    if (ctx.req.method === "POST") {
      const body = (ctx.req.body ?? {}) as Record<string, unknown>;
      const attempt = String(body.wp_page_password ?? "");
      const valid = isTrustedOrigin(ctx.req) && safeEqual(body.csrfToken, ctx.csrfToken);
      if (valid && await pwVerify(attempt, String(lock.password_hash))) {
        ctx.sess.data.wpPassword[page.id](version);
        throw new Redirect(ctx.req.url.pathname + ctx.req.url.search, 303);
      }
      app.fire("suspicious", { ctx, weight: 2, reason: "wp.password: wrong password" }).catch(() => {});
      error = await t`Incorrect password.`;
    }

    const title = (await page.showTitle()).plain() || await t`Protected page`;
    const body = await html.async`<form method=post class=u2-grid style="gap:.75rem">
      <p>${t`This page is password protected.`}</p>
      ${lock.hint ? html`<p><small>${lock.hint}</small></p>` : ""}
      ${error ? html`<u2-alert open variant=warning>${error}</u2-alert>` : ""}
      <input type=hidden name=csrfToken value="${ctx.csrfToken}">
      <input type=password name=wp_page_password required autofocus aria-label="${t`Password`}" placeholder="${t`Password`}">
      <button>${t`Unlock`}</button>
    </form>`;
    ctx.res.headers.set("Cache-Control", "no-store");
    await u2.page(ctx, title, body, { status: 401 });
  }, { signal });
}

export const api: ApiTree = {
  ":pageId": {
    paramSchema: s.number(),
    put: {
      description: "Set or clear a page password (empty string removes protection)",
      access: Access.SUPERUSER,
      input: s.object({ password: s.string(), hint: s.optional(s.string()) }),
      execute: async ({ pageId, password, hint }: { pageId: number; password: string; hint?: string }, ctx: Ctx) => {
        await setPagePassword(ctx.app, pageId, password, hint ?? "");
        return { ok: true, protected: !!password };
      },
    },
    get: {
      description: "Check whether a page is password protected",
      access: Access.SUPERUSER,
      execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => {
        const row = await ctx.app.db.row`SELECT hint FROM wp_page_password WHERE page_id = ${pageId}`;
        return { protected: !!row, hint: row?.hint ?? "" };
      },
    },
  },
};

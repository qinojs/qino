import { Access, html, isTrustedOrigin, pwVerify, Redirect, s, safeEqual } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import dbSchema from "./dbschema.json" with { type: "json" };
import { setPagePassword } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

const protectedPagesCache = new WeakMap<App, Set<number>>();

async function getProtectedPageIds(app: App): Promise<Set<number>> {
  let set = protectedPagesCache.get(app);
  if (set) return set;
  const rows = await app.db.query<{ page_id: number }>`SELECT page_id FROM wp_page_password`;
  set = new Set(rows.map((r) => Number(r.page_id)));
  protectedPagesCache.set(app, set);
  return set;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const clearProtected = (e: { table: { name: string } }) => {
    if (e.table.name === "wp_page_password") protectedPagesCache.delete(app);
  };
  app.db.on("table:insert-after", clearProtected, { signal });
  app.db.on("table:update-after", clearProtected, { signal });
  app.db.on("table:delete-after", clearProtected, { signal });

  app.on("route", async ({ ctx }) => {
    const path = ctx.req.appPath;
    if (path.startsWith("api/") || path.startsWith("backend") || path.startsWith("dbFile/")) return;

    const protectedIds = await getProtectedPageIds(app);
    if (!protectedIds.size) return;

    const cm = cms(app);
    const node = await cm.nodeFromRequest();
    if (!node.exists()) return;
    const page = await node.page();
    if (!protectedIds.has(page.id)) return;

    const lock = await app.db.row`SELECT password_hash, hint FROM wp_page_password WHERE page_id = ${page.id}`;
    if (!lock) return;

    // Editors/admins bypass the visitor password gate.
    if (await page.access() >= 2) return;

    if (ctx.sess?.data.wpPassword[String(page.id)]()) return;

    const t = app.t.in("wp.password");
    let error = "";
    if (ctx.req.method === "POST") {
      const body = (ctx.req.body ?? {}) as Record<string, unknown>;
      const attempt = String(body.wp_page_password ?? "");
      const valid = isTrustedOrigin(ctx.req) && safeEqual(body.csrfToken, ctx.csrfToken);
      if (valid && await pwVerify(attempt, String(lock.password_hash))) {
        if (ctx.sess) ctx.sess.data.wpPassword[String(page.id)](true);
        throw new Redirect(ctx.req.url.pathname + ctx.req.url.search, 303);
      }
      ctx.app.fire("suspicious", { ctx, weight: 2, reason: "wp.password: wrong password" }).catch(() => {});
      error = await t`Incorrect password.`;
    }

    const title = (await page.showTitle()).plain() || await t`Protected page`;
    const body = await html.async`<form method=post class=u2-grid style="gap:.75rem">
      <p>${t`This page is password protected.`}</p>
      ${lock.hint ? html`<p><small>${lock.hint}</small></p>` : ""}
      ${error ? html`<u2-alert open variant=warning>${error}</u2-alert>` : ""}
      <input type=hidden name=csrfToken value="${ctx.csrfToken}">
      <input type=password name=wp_page_password required autofocus placeholder="${t`Password`}">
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
        return { ok: true, protected: Boolean(password) };
      },
    },
    get: {
      description: "Check whether a page is password protected",
      access: Access.SUPERUSER,
      execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => {
        const row = await ctx.app.db.row`SELECT hint, updated FROM wp_page_password WHERE page_id = ${pageId}`;
        return { protected: Boolean(row), hint: row?.hint ?? "" };
      },
    },
  },
};

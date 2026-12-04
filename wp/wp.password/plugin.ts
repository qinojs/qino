import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Access, html, Output, s, unixTime } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const key = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${key}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const derived = scryptSync(password, salt, 32);
  const expected = Buffer.from(hex, "hex");
  return derived.length === expected.length && timingSafeEqual(derived, expected);
}

const protectedPagesCache = new WeakMap<App, Set<number>>();

async function getProtectedPageIds(app: App): Promise<Set<number>> {
  let set = protectedPagesCache.get(app);
  if (set) return set;
  const rows = await app.db.query<{ page_id: number }>`SELECT page_id FROM wp_page_password`;
  set = new Set(rows.map((r) => Number(r.page_id)));
  protectedPagesCache.set(app, set);
  return set;
}

/** Set or clear a page's shared password. */
export async function setPagePassword(app: App, pageId: number, password: string, hint = ""): Promise<void> {
  protectedPagesCache.delete(app);
  const { db } = app;
  if (!password) {
    await db.exec`DELETE FROM wp_page_password WHERE page_id = ${pageId}`;
    return;
  }
  const vals = { password_hash: hashPassword(password), hint, updated: unixTime() };
  const exists = await db.one`SELECT 1 FROM wp_page_password WHERE page_id = ${pageId}`;
  await (exists
    ? db.table("wp_page_password").update({ page_id: pageId }, vals)
    : db.table("wp_page_password").insert({ page_id: pageId, ...vals }));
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
      if (String(body.csrfToken ?? "") === ctx.csrfToken && verifyPassword(attempt, String(lock.password_hash))) {
        if (ctx.sess) ctx.sess.data.wpPassword[String(page.id)](true);
        ctx.res.status = 303;
        ctx.res.headers.set("Location", ctx.req.url.pathname + ctx.req.url.search);
        throw new Output("", { status: 303 });
      }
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

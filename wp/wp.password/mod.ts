import { createHash } from "node:crypto";

import { pwHash, requestStorage, safeEqual, unixTime } from "@qino/qino";
import { invalidateCache } from "@qino/qino/seo";

import type { App, Ctx } from "@qino/qino";

const versionsCache = new WeakMap<App, Promise<Map<number, string>>>();
const versionOf = (hash: string) => createHash("sha256").update(hash).digest("base64url").slice(0, 24);

/** Cached map of password-protected page IDs to a per-change version token. */
export function protectedPageVersions(app: App): Promise<Map<number, string>> {
  return versionsCache.getOrInsertComputed(app, () =>
    app.db.query`SELECT page_id, password_hash FROM wp_page_password`
      .then((rows) => new Map(rows.map((r) => [Number(r.page_id), versionOf(String(r.password_hash))])))
      .catch((e) => { versionsCache.delete(app); throw e; }));
}

export function clearPasswordCache(app: App): void {
  versionsCache.delete(app);
  invalidateCache(app);
}

/** Single decision point: whether `pageId` is open for this visitor (unprotected or unlocked for the current password version). */
export async function isPasswordOpen(app: App, pageId: number, ctx: Ctx | undefined = requestStorage.getStore()): Promise<boolean> {
  const version = (await protectedPageVersions(app)).get(pageId);
  if (!version) return true;
  const unlocked = ctx?.sess.data.wpPassword[pageId]();
  return typeof unlocked === "string" && safeEqual(unlocked, version);
}

/** Set or clear a page's shared password without touching editorial `searchable`. */
export async function setPagePassword(app: App, pageId: number, password: string, hint = ""): Promise<void> {
  const table = app.db.table("wp_page_password");
  if (!password) await table.delete(pageId);
  else await table.ensure({ page_id: pageId, password_hash: await pwHash(password), hint, updated: unixTime() });
  clearPasswordCache(app);
}

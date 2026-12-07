// deno-lint-ignore-file no-explicit-any
import { unixTime } from "@qino/qino";
import { endpoints, exchange, provider } from "@qino/qino/auth.oauth";

import { save, scopesOf } from "./lib/save.ts";

import type { App, Ctx } from "@qino/qino";

export { scopesOf };

/** Renewed this long before it runs out, so a call made with it doesn't fail on the way. */
const MARGIN = 60;

/** The address that grants access to an account at `provider`, asking for `scopes`, and comes back to `returnTo`. */
export function grantUrl(ctx: Ctx, name: string, scopes: string[] = [], returnTo = ctx.req.url.pathname + ctx.req.url.search): string {
  const q = new URLSearchParams({ scope: scopes.join(" "), return_to: returnTo });
  return `${ctx.req.appUrl}oauth/grant/${encodeURIComponent(name)}?${q}`;
}

/** The accounts a user granted access to, without their tokens. */
export const grants = (app: App, usrId: number): Promise<{ provider: string; account: string; label: string; scopes: string; created: number }[]> =>
  app.db.query`SELECT provider, account, label, scopes, created FROM oauth_grant WHERE usr_id = ${usrId} ORDER BY provider, label` as any;

/** Forget the access to an account. Resolves with the deleted count. */
export async function ungrant(app: App, usrId: number, name: string, account: string): Promise<number> {
  return (await app.db.exec`DELETE FROM oauth_grant WHERE usr_id = ${usrId} AND provider = ${name} AND account = ${account}`).affectedRows;
}

// Refreshes in flight, per app and account: two tiles asking at once must not spend a rotating refresh token twice.
const pending = new WeakMap<App, Map<string, Promise<string | undefined>>>();

/**
 * A valid access token for `scopes` at `provider` — renewed with the refresh token when it runs out.
 * Undefined if the user granted no account these scopes (then link to `grantUrl`), or the
 * provider refused to renew it (revoked: the user grants it again). With several accounts, `account`
 * picks one (its id or label, e.g. the address); else the first that has the scopes.
 */
export async function token(app: App, usrId: number, name: string, scopes: string[] = [], account?: string): Promise<string | undefined> {
  const rows: any[] = await app.db.query`SELECT * FROM oauth_grant WHERE usr_id = ${usrId} AND provider = ${name} ORDER BY created`;
  const row = rows.find((r) => (!account || r.account === account || r.label === account) && scopes.every((s) => scopesOf(r.scopes).includes(s)));
  if (!row?.access_token) return;
  if (!Number(row.expires) || Number(row.expires) - MARGIN > unixTime()) return row.access_token;
  if (!row.refresh_token) return;
  let map = pending.get(app);
  if (!map) pending.set(app, map = new Map());
  const key = `${usrId}/${name}/${row.account}`;
  const run = map.get(key) ?? refresh(app, row).finally(() => map.delete(key));
  map.set(key, run);
  return run;
}

async function refresh(app: App, row: any): Promise<string | undefined> {
  const p = await provider(app, row.provider);
  const { ok, status, tok } = await exchange(p, await endpoints(p), { grant_type: "refresh_token", refresh_token: row.refresh_token });
  if (ok && tok.access_token) {
    await save(app, row, tok);
    return tok.access_token;
  }
  console.warn("oauth refresh failed:", row.provider, status, tok?.error ?? "");
  // revoked or expired for good: forget the tokens; the account stays listed, to grant it again
  if (tok?.error === "invalid_grant") await save(app, row, { access_token: "", refresh_token: "" });
}

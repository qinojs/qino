// deno-lint-ignore-file no-explicit-any
import { unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

/** Scopes as a provider writes them: space-separated, GitHub comma-separated. */
export const scopesOf = (value: unknown): string[] => [...new Set(String(value ?? "").split(/[\s,]+/).filter(Boolean))];

/** Store what a token endpoint answered. A provider that rotates its refresh token sends a new one;
 *  one that doesn't keeps the old one valid. No `expires_in` = no known end. */
export async function save(app: App, row: { usr_id: number; provider: string; account: string; label?: string }, tok: any, asked: string[] = []): Promise<void> {
  const now = unixTime(), { usr_id, provider: name, account } = row;
  const vals: Record<string, unknown> = {
    usr_id, provider: name, account,
    access_token: String(tok.access_token ?? ""),
    expires: tok.expires_in ? now + Number(tok.expires_in) : 0,
    updated: now,
    ...("refresh_token" in tok && { refresh_token: String(tok.refresh_token ?? "") }),
    ...((tok.scope || asked.length) && { scopes: scopesOf(tok.scope ?? asked.join(" ")).join(" ") }),
    ...(row.label && { label: row.label }),
  };
  const table = app.db.table("oauth_grant");
  if (await table.update(vals) === undefined) await table.insert({ label: "", scopes: "", refresh_token: "", created: now, ...vals });
}

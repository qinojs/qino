import { ApiError, randB64, sha256b64url, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

/** A kind of ticket, declared by a module as `export const tickets` keyed by purpose. */
export type TicketKind = {
  ttl?: number | null;
  uses?: number;
  /** The action: gets the ticket's payload plus the redeemer's input. */
  redeem?(app: App, ticket: Ticket, input?: unknown): unknown;
};

export type Ticket = { purpose: string; data: unknown; expires?: number; created: number };

const TTL = 24 * 60 * 60;

// A purpose is global — prefix it with the module that declares it.
function kindOf(app: App, purpose: string): TicketKind {
  for (const mod of app.modules.linked()) {
    const kind = mod.plugin.tickets?.[purpose];
    if (kind) return kind;
  }
  throw new Error(`ticket: no kind "${purpose}" — declare it in a module's tickets export`);
}

/** Issue a ticket. The handle it resolves with is the whole secret — hand it to one person only. */
export async function issue(app: App, purpose: string, data?: unknown): Promise<string> {
  const kind = kindOf(app, purpose);
  const now = unixTime();
  const handle = randB64(32);
  await app.db.table("ticket").insert({
    hash: await sha256b64url(handle),
    purpose,
    data: JSON.stringify(data ?? null),
    expires: kind.ttl === null ? null : now + (kind.ttl ?? TTL),
    uses: kind.uses ?? 1,
    used: 0,
    created: now,
  });
  return handle;
}

async function checkHash(app: App, hash: string, purpose?: string): Promise<Ticket | undefined> {
  const row = await app.db.row`SELECT * FROM ticket WHERE hash = ${hash}`;
  if (!row || Number(row.used) >= Number(row.uses)) return;
  if (purpose && String(row.purpose) !== purpose) return;
  if (row.expires != null && Number(row.expires) < unixTime()) return;
  return {
    purpose: String(row.purpose),
    data: JSON.parse(String(row.data ?? "null")),
    expires: row.expires == null ? undefined : Number(row.expires),
    created: Number(row.created),
  };
}

/** The ticket, if still valid — without using it. `purpose`: the kind the caller accepts. */
export async function check(app: App, handle: string, purpose?: string): Promise<Ticket | undefined> {
  return checkHash(app, await sha256b64url(handle), purpose);
}

/** Use it; resolves with `redeem`'s result, or the ticket if the kind has none. */
export async function redeem(app: App, handle: string, purpose?: string, input?: unknown): Promise<unknown> {
  const hash = await sha256b64url(handle);
  const ticket = await checkHash(app, hash, purpose);
  if (!ticket) throw new ApiError(404, "Nothing to redeem");
  // one statement, so parallel redemptions can't both pass; before the handler, so a throwing
  // handler still uses up the ticket
  const spent = await app.db.exec`UPDATE ticket SET used = used + 1 WHERE hash = ${hash} AND used < uses`;
  if (!spent.affectedRows) throw new ApiError(404, "Nothing to redeem");
  return await kindOf(app, ticket.purpose).redeem?.(app, ticket, input) ?? ticket;
}

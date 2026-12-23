// deno-lint-ignore-file no-explicit-any
import { Access, addContact, ApiError, contactOwner, identified, Output, Redirect, s, safeEqual, unixTime } from "@qino/qino";
import { proof } from "@qino/qino/auth";

import { asGet, authorize, callbackUrl, claimsOf, endpoints, exchange, identity, ownCallback, provider, safeReturn } from "./lib/provider.ts";
import { links, unlink } from "./mod.ts";

import type { ApiTree, App, Ctx, Params } from "@qino/qino";
import type { Factor } from "@qino/qino/auth";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

// No stepUp: the provider answers from its own session, so it says nothing about who is here now.
export const authFactors: Factor[] = [{
  name: "oauth",
  label: "External login",
  has: async (app, usrId) => !!await app.db.one`SELECT 1 FROM oauth_provider_usr WHERE usr_id = ${usrId} LIMIT 1`,
}];

export const api: ApiTree = {
  get: {
    description: "The providers the current user signs in through",
    access: Access.USER,
    execute: async (_: unknown, ctx: Ctx) => {
      const rows = await links(ctx.app, ctx.userId);
      return rows.map((r) => ({ provider: r.provider, sub: r.sub, created: r.created, lastUsed: r.last_used }));
    },
  },

  connect: {
    post: {
      description: "Ask to connect a provider to this account — the round trip that follows needs it",
      access: Access.USER,
      requireStepUp: true,
      execute: async (_: unknown, ctx: Ctx) => {
        await ctx.sess.data.oauth.proved(unixTime()); // the round trip starts right after
        return { ok: true };
      },
    },
  },

  ":provider": {
    paramSchema: s.string(),
    ":sub": {
      paramSchema: s.string(),
      delete: {
        description: "Disconnect one provider account",
        access: Access.USER,
        requireStepUp: true,
        execute: async ({ provider, sub }: Params, ctx: Ctx) => {
          if (!await unlink(ctx.app, ctx.userId, String(provider), String(sub))) throw new ApiError(404, "Not found");
          return { ok: true };
        },
      },
    },
  },
};

/**
 * Map an identity to a usr id (0 = deny). A saved `sub` wins (stable, unlike the e-mail). Unknown
 * identities are matched by verified e-mail, optionally created, then linked.
 *
 * With a signed-in user it means "connect to me": linked to that user; an identity of another user
 * is refused. A pending login (second factor) only accepts an existing link.
 */
export async function resolveUser(ctx: Ctx, p: any, id: ReturnType<typeof identity>): Promise<number> {
  const db = ctx.app.db;
  const here = identified(ctx);
  // Refuse e-mails outside the allowed domains — but without an e-mail (Apple) keep existing links.
  const domains = String(p.allowed_domains ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  if (id.email && domains.length && !domains.includes(id.email.split("@")[1] ?? "")) return 0;

  if (id.sub) {
    const linked = Number(await db.one`SELECT usr_id FROM oauth_provider_usr WHERE provider = ${p.name} AND sub = ${id.sub}`);
    if (linked) {
      if (here && here !== linked) return 0;
      db.exec`UPDATE oauth_provider_usr SET last_used = ${unixTime()} WHERE provider = ${p.name} AND sub = ${id.sub}`.catch(() => {}); // background write
      return linked;
    }
  }

  // A pending login only accepts an existing link; otherwise a password holder could connect their
  // own provider account as second factor. Connecting needs a session.
  if (here && !ctx.userId) return 0;
  let usrId = ctx.userId;
  // `trust_email`: the provider only hands out confirmed addresses but doesn't say so (Facebook) — good
  // enough for a new account, never to enter an existing one
  const trusted = !id.verified && !!Number(p.trust_email ?? 0);
  if (!usrId) {
    // Only verified e-mails; a missing claim counts as unverified (editable provider e-mails would
    // otherwise allow takeovers).
    if (!id.email || !(id.verified || trusted)) return 0;
    // whoever owns the address owns the account — the contact is proven, a login handle is not
    usrId = await contactOwner(db, "email", id.email) ?? 0;
    if (usrId && trusted) return 0;
    if (!usrId) {
      // a taken login handle is someone's account: they sign in and connect, nobody gets a twin
      if (!p.auto_create || await db.one`SELECT id FROM usr WHERE LOWER(TRIM(username)) = ${id.email}`) return 0;
      usrId = Number(await db.table("usr").insert({
        username: id.email, active: 1, pw: "", superuser: 0, given_name: id.given_name, family_name: id.family_name,
      }));
    }
  }
  // A provider-verified address counts like our own verification; addresses of other users stay theirs.
  if (id.email && (id.verified || trusted && !ctx.userId)) await addContact(db, usrId, "email", id.email).catch(() => {});
  if (id.sub) {
    const now = unixTime();
    await db.table("oauth_provider_usr").insert({ provider: p.name, sub: id.sub, usr_id: usrId, created: now, last_used: now });
  }
  return usrId;
}

const CONNECT_TTL = 300;

/** Redirect the browser to the provider's authorization endpoint (OIDC uses code flow + PKCE). */
async function start(ctx: Ctx, name: string): Promise<never> {
  // Signed in, this adds a way into the account. Routes can't require a step-up (it would be a 403
  // page), so the button calls `connect` first.
  const proved = Number(ctx.sess.data.oauth.proved() ?? 0);
  if (ctx.userId && unixTime() - proved > CONNECT_TTL) throw new Output("connect not confirmed", { status: 403 });

  const p = await provider(ctx.app, name);
  const e = await endpoints(p);
  const { url, state, nonce, verifier } = await authorize(p, e, ownCallback(ctx, name), p.scopes || "openid email profile");
  // one-shot, for the callback; replacing the whole value also spends the `connect` mark
  ctx.sess.data.oauth({ prov: name, state, nonce, verifier, returnTo: safeReturn(ctx.req.appUrl, ctx.req.query.return_to) });
  throw new Redirect(url);
}

/** Provider redirect back: exchange the code, obtain identity (id_token or userinfo), log in. */
async function callback(ctx: Ctx, name: string): Promise<never> {
  asGet(ctx);
  const q = ctx.req.query;
  const { prov, state, nonce, verifier, returnTo } = (ctx.sess.data.oauth() ?? {}) as Record<string, string>;
  ctx.sess.data.oauth({}); // spent whatever the outcome
  if (prov !== name || !state || !q.code || !safeEqual(q.state, state)) throw new Output("oauth state mismatch", { status: 400 });

  const p = await provider(ctx.app, name);
  const e = await endpoints(p);

  const { ok, status, tok } = await exchange(p, e, {
    grant_type: "authorization_code", code: q.code, redirect_uri: callbackUrl(ctx, p), ...(verifier && { code_verifier: verifier }),
  });
  if (!ok) { console.error("oauth token exchange failed:", name, status, tok?.error ?? ""); throw new Output("oauth token exchange failed", { status: 502 }); }
  const claims = await claimsOf(p, e, tok, nonce);

  const usrId = await resolveUser(ctx, p, identity(claims));
  // Same user: a provider was connected, no new session. A missing factor is asked for on the return
  // page; an empty list means the login can't be finished.
  const missing = usrId && usrId !== ctx.userId ? await proof(ctx, "oauth", usrId) : undefined;
  if (!usrId || missing?.length === 0) throw new Output("oauth login denied", { status: 403 });
  throw new Redirect(safeReturn(ctx.req.appUrl, returnTo));
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => {
    const path = ctx.req.appPath;
    if (path.startsWith("oauth/start/")) return start(ctx, path.slice("oauth/start/".length));
    if (path.startsWith("oauth/callback/")) return callback(ctx, path.slice("oauth/callback/".length));
  }, { signal });
}

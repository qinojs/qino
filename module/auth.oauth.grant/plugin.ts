import { Access, ApiError, Output, Redirect, s, safeEqual } from "@qino/qino";
import { asGet, authorize, claimsOf, discover, endpoints, exchange, identity, ownCallback, provider, safeReturn } from "@qino/qino/auth.oauth";

import { save, scopesOf } from "./lib/save.ts";
import { grants, ungrant } from "./mod.ts";

import type { ApiTree, App, Ctx, Params } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

const NAME = "auth.oauth.grant", START = "oauth/grant/", BACK = "oauth/granted/";

export const api: ApiTree = {
  get: {
    description: "The external accounts the current user granted access to, with their scopes",
    access: Access.USER,
    execute: (_: unknown, ctx: Ctx) => grants(ctx.app, ctx.userId),
  },
  ":provider": {
    paramSchema: s.string(),
    ":account": {
      paramSchema: s.string(),
      delete: {
        description: "Forget the access to one external account",
        access: Access.USER,
        execute: async ({ provider: name, account }: Params, ctx: Ctx) => {
          if (!await ungrant(ctx.app, ctx.userId, String(name), String(account))) throw new ApiError(404, "Not found");
          return { ok: true };
        },
      },
    },
  },
};

/** To the provider, asking for the scopes wanted plus those already granted: a provider hands out one
 *  token for all of them, so a new grant must not lose the old ones. Unknown parameters are ignored
 *  by every provider (RFC 6749 3.1), so what one needs for a refresh token goes to all. */
async function start(ctx: Ctx, name: string): Promise<never> {
  if (!ctx.userId) throw new Output("sign in first", { status: 403 });
  const p = await provider(ctx.app, name);
  const e = await endpoints(p);
  const had = (await grants(ctx.app, ctx.userId)).filter((g) => g.provider === name).flatMap((g) => scopesOf(g.scopes));
  const offline = e.oidc && (await discover(p.issuer)).scopes_supported?.includes("offline_access") ? ["offline_access"] : [];
  // which account it is: OIDC says so in the id_token, plain OAuth2 at userinfo with the login's scopes
  const who = e.oidc ? ["openid", "email"] : scopesOf(p.scopes);
  const scopes = scopesOf([...who, ...offline, ...had, ...scopesOf(ctx.req.query.scope)].join(" "));
  const { url, state, nonce, verifier } = await authorize(p, e, ownCallback(ctx, name, BACK), scopes.join(" "), {
    access_type: "offline", // Google: a refresh token only with it,
    prompt: "consent", // and only when asked again; OIDC's offline_access requires it too
  });
  ctx.sess.data[NAME]({ prov: name, state, nonce, verifier, scopes, returnTo: safeReturn(ctx.req.appUrl, ctx.req.query.return_to) });
  throw new Redirect(url);
}

/** Back from the provider: exchange the code, learn which account it is, keep the tokens. */
async function back(ctx: Ctx, name: string): Promise<never> {
  asGet(ctx);
  const q = ctx.req.query;
  const { prov, state, nonce, verifier, scopes, returnTo } = (ctx.sess.data[NAME]() ?? {}) as { prov?: string; state?: string; nonce: string; verifier?: string; scopes?: string[]; returnTo?: string };
  ctx.sess.data[NAME]({}); // spent whatever the outcome
  if (!ctx.userId || prov !== name || !state || !q.code || !safeEqual(q.state, state)) throw new Output("oauth state mismatch", { status: 400 });

  const p = await provider(ctx.app, name);
  const e = await endpoints(p);
  const { ok, status, tok } = await exchange(p, e, {
    grant_type: "authorization_code", code: q.code, redirect_uri: p.redirect_uri || ownCallback(ctx, name, BACK), ...(verifier && { code_verifier: verifier }),
  });
  if (!ok || !tok.access_token) {
    console.error("oauth grant failed:", name, status, tok?.error ?? "");
    throw new Output("oauth grant failed", { status: 502 });
  }
  const id = identity(await claimsOf(p, e, tok, nonce));
  if (!id.sub) throw new Output("oauth grant: the provider did not say which account", { status: 502 });
  const label = id.email || `${id.given_name} ${id.family_name}`.trim() || id.sub;
  await save(ctx.app, { usr_id: ctx.userId, provider: name, account: id.sub, label }, tok, scopes);
  throw new Redirect(safeReturn(ctx.req.appUrl, returnTo));
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => {
    const path = ctx.req.appPath;
    if (path.startsWith(START)) return start(ctx, path.slice(START.length));
    if (path.startsWith(BACK)) return back(ctx, path.slice(BACK.length));
  }, { signal });
}

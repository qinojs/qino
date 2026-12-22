// deno-lint-ignore-file no-explicit-any
import { createHmac } from "node:crypto";
import { b64url, Output, randB64, Redirect, sha256b64url, unb64url, unixTime } from "@qino/qino";

import type { App, Ctx } from "@qino/qino";

export const UTF8 = new TextEncoder();
const DEC = new TextDecoder();

/** Decode a JWT payload without checking the signature — fine here: it comes from the token
 *  endpoint over TLS (allowed by OIDC). */
export function jwtPayload(token: string) {
  try {
    return JSON.parse(DEC.decode(unb64url(token.split(".")[1] ?? "")));
  } catch {
    throw new Output("oauth token invalid", { status: 400 });
  }
}

// public IdP metadata, keyed by issuer — identical across tenants, so a shared cache is safe
const discoveryCache = new Map<string, Promise<any>>();
export function discover(issuer: string) {
  return discoveryCache.getOrInsertComputed(issuer, () => {
    const doc = fetch(issuer.replace(/\/$/, "") + "/.well-known/openid-configuration", { signal: AbortSignal.timeout(10_000) })
      .then((r) => { if (!r.ok) throw new Output("oauth discovery failed", { status: 502 }); return r.json(); });
    doc.catch(() => discoveryCache.delete(issuer)); // never cache a failed lookup
    return doc;
  });
}

/** A provider's endpoints. `authorize_url` set = OAuth2 (identity via userinfo); else OIDC discovery. */
export async function endpoints(p: any): Promise<{ authorize: string; token: string; userinfo?: string; issuer?: string; oidc: boolean }> {
  if (p.authorize_url) return { authorize: p.authorize_url, token: p.token_url, userinfo: p.userinfo_url || undefined, oidc: false };
  const m = await discover(p.issuer);
  return { authorize: m.authorization_endpoint, token: m.token_endpoint, userinfo: m.userinfo_endpoint, issuer: m.issuer, oidc: true };
}

/** The client secret. With `key_id` set it is an ES256 JWT, signed with the private key kept in `client_secret`
 *  (Apple: `iss` = Team ID); fresh per exchange, so it never expires on its own. */
export async function clientSecret(p: any, aud: string): Promise<string> {
  if (!p.key_id) return p.client_secret;
  const pkcs8 = Uint8Array.fromBase64(String(p.client_secret).replace(/-----[^-]+-----|\s/g, ""));
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const enc = (o: unknown) => b64url(UTF8.encode(JSON.stringify(o)));
  const now = unixTime();
  const data = enc({ alg: "ES256", kid: p.key_id }) + "." +
    enc({ iss: p.team_id || p.client_id, sub: p.client_id, aud, iat: now, exp: now + 300 });
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, UTF8.encode(data));
  return data + "." + b64url(new Uint8Array(sig));
}

/** Signature of a relayed state; auth.oauth.relay checks it the same way. */
export const stateSig = (key: string, data: string) => createHmac("sha256", key).update(data).digest("base64url").slice(0, 22);

export const ownCallback = (ctx: Ctx, name: string, path = "oauth/callback/") => ctx.req.url.origin + ctx.req.appUrl + path + encodeURIComponent(name);
/** Where the provider sends the browser back. A set `redirect_uri` is a shared callback, e.g. auth.oauth.relay. */
export const callbackUrl = (ctx: Ctx, p: any): string => p.redirect_uri || ownCallback(ctx, p.name);

/** form_post: a cross-site POST carries no SameSite=Lax session cookie, so come back as a GET. */
export function asGet(ctx: Ctx): void {
  if (ctx.req.method !== "POST") return;
  const u = ctx.req.url.toURL();
  for (const [k, v] of Object.entries(ctx.req.body ?? {})) u.searchParams.set(k, String(v));
  throw new Redirect(u.href, 303);
}

/** Only allow local, same-app return targets — blocks open-redirect via ?return_to=. */
export const safeReturn = (base: string, raw: unknown) =>
  typeof raw === "string" && /^\/(?![/\\])[^\x00-\x1f]*$/.test(raw) ? raw : base;

export async function provider(app: App, name: string): Promise<any> {
  // a seeded provider without client_id is not set up: unknown, as in `providers()`
  const p = await app.db.row`SELECT * FROM oauth_provider WHERE name = ${name} AND client_id <> ''`;
  if (!p) throw new Output("unknown login provider", { status: 404 });
  return p;
}

/** Normalize an id_token / userinfo response to common identity fields. */
export function identity(c: any): { sub: string; email: string; verified: boolean; given_name: string; family_name: string } {
  const full = String(c.name ?? c.global_name ?? c.username ?? c.login ?? "").trim();
  const [first, ...rest] = full.split(/\s+/);
  return {
    sub: String(c.sub ?? c.id ?? ""), // OIDC calls it sub, plain OAuth2 userinfos usually id
    email: String(c.email ?? "").trim().toLowerCase(),
    // missing counts as unconfirmed; Microsoft sends the optional claim xms_edov instead
    verified: String(c.email_verified ?? c.verified ?? c.xms_edov) === "true",
    given_name: String(c.given_name ?? first),
    family_name: String(c.family_name ?? rest.join(" ")),
  };
}

/** Where to send the browser to sign in or grant `scope`, plus what the way back checks. `own` is this
 *  module's callback; a shared `redirect_uri` (auth.oauth.relay) learns it from the state, signed with
 *  the client secret, so a relay that knows it trusts the target without a host list. */
export async function authorize(p: any, e: Awaited<ReturnType<typeof endpoints>>, own: string, scope: string, extra: Record<string, string> = {}) {
  const redirectUri = p.redirect_uri || own;
  const rnd = randB64(24), target = b64url(UTF8.encode(own));
  const state = redirectUri === own ? rnd : `${rnd}.${target}.${stateSig(String(p.client_secret).trim(), `${rnd}.${target}`)}`;
  const nonce = randB64(24), verifier = e.oidc ? randB64(48) : "";
  const u = new URL(e.authorize);
  const params: Record<string, string> = { response_type: "code", client_id: p.client_id, redirect_uri: redirectUri, scope, state, ...extra };
  if (p.response_mode) params.response_mode = p.response_mode; // e.g. form_post (Apple)
  if (e.oidc) Object.assign(params, { // PKCE + nonce only for OIDC; plain-OAuth2 providers (e.g. GitHub) may reject them
    nonce, code_challenge: await sha256b64url(verifier), code_challenge_method: "S256",
  });
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return { url: u.href, state, nonce, verifier };
}

/** A call to the token endpoint (`authorization_code` or `refresh_token`), with the client's credentials. */
export async function exchange(p: any, e: Awaited<ReturnType<typeof endpoints>>, form: Record<string, string>): Promise<{ ok: boolean; status: number; tok: any }> {
  const res = await fetch(e.token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ ...form, client_id: p.client_id, client_secret: await clientSecret(p, e.issuer ?? p.issuer) }),
    signal: AbortSignal.timeout(10_000),
  });
  return { ok: res.ok, status: res.status, tok: await res.json().catch(() => ({})) };
}

/** Who the token is for: the checked id_token (OIDC), else the userinfo endpoint (plain OAuth2). */
export async function claimsOf(p: any, e: Awaited<ReturnType<typeof endpoints>>, tok: any, nonce: string): Promise<any> {
  if (tok.id_token) {
    const claims = jwtPayload(tok.id_token);
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    // a multi-tenant issuer (Microsoft "common") names the user's tenant: .../{tenantid}/v2.0
    const issuer = String(e.issuer ?? p.issuer).replace("{tenantid}", String(claims.tid ?? ""));
    const issOk = String(claims.iss ?? "").replace(/\/$/, "") === issuer.replace(/\/$/, "");
    if (!issOk || !aud.includes(p.client_id) || claims.nonce !== nonce || !(claims.exp >= unixTime()))
      throw new Output("oauth token invalid", { status: 400 });
    return claims;
  }
  if (!e.userinfo || !tok.access_token) throw new Output("oauth token exchange failed", { status: 502 });
  const bearer = { authorization: "Bearer " + tok.access_token, accept: "application/json", "user-agent": "qino" };
  const claims = await fetch(e.userinfo, { headers: bearer, signal: AbortSignal.timeout(10_000) }).then((r) => r.json()).catch(() => ({}));
  if (!claims.email && p.email_url) { // e.g. GitHub returns the primary e-mail from a separate endpoint
    const list = await fetch(p.email_url, { headers: bearer, signal: AbortSignal.timeout(10_000) }).then((r) => r.json()).catch(() => []);
    const primary = Array.isArray(list) ? list.find((m) => m.primary && m.verified) : null;
    if (primary) { claims.email = primary.email; claims.email_verified = true; }
  }
  return claims;
}

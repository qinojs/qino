import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { unixTime } from "./util.ts";

import type { App } from "./App.ts";
import type { Session } from "./SessionManager.ts";

const ENCODER = new TextEncoder();
const TTL = 4 * 3600;
const SIGNATURE_LENGTH = 22;

/** base64url (RFC 4648) — no padding, URL-safe alphabet. */
export const b64url = (bytes: Uint8Array): string => bytes.toBase64({ alphabet: "base64url", omitPadding: true });
export const unb64url = (str: string): Uint8Array<ArrayBuffer> => Uint8Array.fromBase64(str, { alphabet: "base64url" });

/** n random bytes as base64url. */
export const randB64 = (n: number): string => b64url(crypto.getRandomValues(new Uint8Array(n)));

const sha256 = (str: string, enc: "base64" | "base64url" | "hex") => createHash("sha256").update(str).digest(enc);

/** SHA-256 of a string as base64 (44 chars), as used by CSP hashes and SRI `integrity`. */
export const sha256b64 = async (str: string): Promise<string> => sha256(str, "base64");

/** SHA-256 as base64url (43 chars), safe in columns and URLs. Used for PKCE. */
export const sha256b64url = async (str: string): Promise<string> => sha256(str, "base64url");

/** MD5 as hex (32 chars): a short key for long values, not a security hash. */
export const md5 = (str: string): string => createHash("md5").update(str).digest("hex");

/** SHA-256 as hex (64 chars), e.g. a content hash in a column. */
export const sha256hex = async (str: string): Promise<string> => sha256(str, "hex");

export const uid = (length?: number): string => randB64(16).slice(0, length);

/** How a cookie token (`client.hash`, `sess.token`) is stored and looked up: a leaked database holds
 *  no usable credential. A token is 128 random bits, so a fast hash suffices; 126 bits are kept to
 *  fit the 22-char column. `~` never occurs in a plain token, so stored digests are told apart. */
export const tokenDigest = (token: string): string => "~" + sha256(token, "base64url").slice(0, 21);

/**
 * Signature over `parts` with the app's secret. Parts are joined with a separator they can't
 * contain, so `["ab", "c"]` and `["a", "bc"]` differ. Use `module.what` as the first part, so a
 * signature can't be reused elsewhere. Verify by signing again and comparing with `safeEqual`, at
 * the length *you* chose, never the length received.
 */
export const keyed = async (app: App, parts: string[], len?: number): Promise<string> =>
  mac(await appSecret(app), parts.join("\0"), len);

/** Constant-time token compare (CSRF etc.); coerces untrusted input to string. */
export function safeEqual(a: unknown, b: string): boolean {
  const ab = ENCODER.encode(String(a ?? "")), bb = ENCODER.encode(b);
  return ab.byteLength === bb.byteLength && timingSafeEqual(ab, bb);
}

type Params = { exp?: unknown; sig?: unknown };
type SessionState = "ok" | "expired" | "forged" | "unsigned";
type PermanentState = "ok" | "forged" | "unsigned";

function sign(sess: Session, resource: string, options?: { ttl?: number }): { exp: string; sig: string };
function sign(app: App, resource: string): Promise<{ sig: string }>;
function sign(owner: Session | App, resource: string, options: { ttl?: number } = {}) {
  if (!isSession(owner)) return appSecret(owner).then(secret => ({ sig: mac(secret, resource) }));
  // a step of a quarter ttl: the link stays the same for that long, so browsers can cache it
  const ttl = options.ttl ?? TTL, step = Math.max(1, Math.floor(ttl / 4));
  const exp = Math.ceil((unixTime() + ttl) / step) * step;
  return { exp: String(exp), sig: mac(sessionSecret(owner), `${resource}\0${exp}`) };
}

function verify(sess: Session, resource: string, params: Params): SessionState;
function verify(app: App, resource: string, params: Params): Promise<PermanentState>;
function verify(owner: Session | App, resource: string, params: Params) {
  return isSession(owner) ? verifySession(owner, resource, params) : verifyPermanent(owner, resource, params);
}

export const grant = { sign, verify };

function isSession(owner: Session | App): owner is Session {
  return "data" in owner;
}

function sessionSecret(sess: Session) {
  const item = sess.data.core.grantKey;
  let value = String(item() ?? "");
  if (!value) item(value = uid());
  return value;
}

function verifySession(sess: Session, resource: string, { exp, sig }: Params): SessionState {
  const raw = String(exp ?? ""), given = String(sig ?? "");
  if (!raw && !given) return "unsigned";
  const secret = String(sess.data.core.grantKey() ?? ""); // none: this session never signed anything
  if (!secret || !/^\d{1,12}$/.test(raw) || !safeEqual(given, mac(secret, `${resource}\0${raw}`))) return "forged";
  return Number(raw) < unixTime() ? "expired" : "ok";
}

async function verifyPermanent(app: App, resource: string, { sig }: Params): Promise<PermanentState> {
  const given = String(sig ?? "");
  if (!given) return "unsigned";
  return safeEqual(given, mac(await appSecret(app), resource)) ? "ok" : "forged";
}

/** The app's signing key, created by core on first init. */
async function appSecret(app: App) {
  const secret = String(await app.settings.core._secret ?? "");
  if (!secret) throw new Error("Core secret is not initialized");
  return secret;
}

function mac(secret: string, resource: string, len = SIGNATURE_LENGTH) {
  return createHmac("sha256", secret).update(resource).digest("base64url").slice(0, len);
}

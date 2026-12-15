// deno-lint-ignore-file no-explicit-any
import { hostAllowed, identified, unixTime, b64url, unb64url, randB64, Access, AccessError, Output, s } from "@qino/qino";
import { proof } from "@qino/qino/auth";
import { verifyAuthenticationResponse, verifyRegistrationResponse } from "@simplewebauthn/server";

import type { ApiTree, App, Db, Ctx } from "@qino/qino";
import type { Factor } from "@qino/qino/auth";
import type { Jobs } from "@qino/qino/cron";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

export const authFactors: Factor[] = [{
  name: "webauthn",
  label: "Passkey",
  stepUp: true,
  order: 10,
  // without it every user would count as having a passkey: a second-factor login would ask them for one
  has: async (app, usrId) => !!await app.db.one`SELECT 1 FROM webauthn_credential WHERE usr_id = ${usrId} LIMIT 1`,
}];

export const settingsSchema = {
  properties: {
    rpId:   { type: "string", description: "Relying Party ID — domain without protocol, e.g. example.com — default: host of core.url without www." },
  },
};

export const cron = {
  challenges: {
    every: "hour",
    jitter: 15 * 60,
    run: (app) => app.db.exec`DELETE FROM webauthn_challenge WHERE expires < ${unixTime()}`,
  },
} satisfies Jobs;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CHALLENGE_TTL = 5 * 60;

const ownHost = async (app: App) => URL.parse(String(await app.settings.core.url ?? ""))?.hostname ?? "";

/** The app's hosts, as the core guard sees them: core.hosts plus the host of core.url. */
const appHosts = async (app: App) => `${await app.settings.core.hosts ?? ""} ${await ownHost(app)}`;

async function getRpId(app: App) {
  return String(await app.settings["auth.webauthn"].rpId ?? "")
    || (await ownHost(app)).replace(/^www\./, "") || "localhost";
}

/** Origins accepted in clientDataJSON: the request's, if its host is under rpId or one of the app's hosts. */
export async function expectedOrigins(ctx: Ctx, rpId: string): Promise<string[]> {
  const { hostname, origin } = ctx.req.url;
  const ok = hostname === rpId || hostname.endsWith("." + rpId) || hostAllowed(await appHosts(ctx.app), hostname);
  return ok ? [origin] : [];
}

/** Related origins: the app's other domains may use passkeys of rpId. */
export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => {
    if (ctx.req.appPath !== ".well-known/webauthn") return;
    return (async () => {
      const hosts = new Set((await appHosts(app)).split(/[\s,]+/).filter((h) => h && !h.startsWith("*.")));
      throw new Output({ origins: [...hosts].map((h) => "https://" + h) });
    })();
  }, { signal });
}

async function storeChallenge(db: Db, challenge: string, usrId: number, type: "register" | "login" | "confirm") {
  const token = randB64(24);
  await db.table("webauthn_challenge").insert({ token, challenge, usr_id: usrId, type, expires: unixTime() + CHALLENGE_TTL });
  return token;
}

async function consumeChallenge(db: Db, token: string, type: string): Promise<{ challenge: string; usr_id: number } | null> {
  const row = await db.row`SELECT challenge, usr_id FROM webauthn_challenge WHERE token = ${token} AND type = ${type} AND expires > ${unixTime()}`;
  if (!row) return null;
  // the delete decides the race: of parallel verifies only one gets a successful delete
  if (!await db.table("webauthn_challenge").delete(token)) return null;
  return { challenge: row.challenge, usr_id: Number(row.usr_id) };
}

// shared request shape for the two assertion-verify endpoints (login + step-up confirm)
const assertionInput = s.object({
  token:             s.string(),
  credentialId:      s.string(),
  clientDataJSON:    s.string(),
  authenticatorData: s.string(),
  signature:         s.string(),
});

async function verifyAssertion(
  ctx: Ctx,
  { credentialId, clientDataJSON, authenticatorData, signature }: any,
  expectedChallenge: string,
): Promise<{ ok: false; error: string } | { ok: true; cred: any; newCounter: number }> {
  const cred = await ctx.app.db.row`SELECT * FROM webauthn_credential WHERE credential_id = ${credentialId}`;
  if (!cred) return { ok: false, error: "credential_not_found" };

  const rpId = await getRpId(ctx.app);
  const expectedOrigin = await expectedOrigins(ctx, rpId);
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response: {
        id: credentialId, rawId: credentialId,
        response: { clientDataJSON, authenticatorData, signature },
        type: "public-key",
        clientExtensionResults: {},
      },
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpId,
      credential: {
        id: credentialId,
        publicKey: unb64url(cred.public_key),
        counter: Number(cred.sign_count),
      },
      requireUserVerification: true,
    });
    if (!verified) return { ok: false, error: "verification_failed" };
    return { ok: true, cred, newCounter: authenticationInfo.newCounter };
  } catch {
    return { ok: false, error: "verification_failed" };
  }
}

// ─── API ──────────────────────────────────────────────────────────────────────

export const api: ApiTree = {

  register: {
    challenge: {
      post: {
        description: "Request WebAuthn registration challenge",
        access: Access.USER,
        requireStepUp: true,
        execute: async (_: unknown, ctx: Ctx) => {
          const db = ctx.app.db;
          const challenge = randB64(32);
          const [rpId, creds, token] = await Promise.all([
            getRpId(ctx.app),
            db.col`SELECT credential_id FROM webauthn_credential WHERE usr_id = ${ctx.userId}`,
            storeChallenge(db, challenge, ctx.userId, "register"),
          ]);
          const usr = ctx.user; // loaded with the request
          return {
            token,
            publicKey: {
              rp: { id: rpId, name: rpId },
              user: {
                id: b64url(new TextEncoder().encode(String(ctx.userId))),
                name: String(usr?.username ?? ctx.userId),
                displayName: [usr?.given_name, usr?.family_name].filter(Boolean).join(" ") || String(usr?.username ?? ctx.userId),
              },
              challenge,
              pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
              timeout: CHALLENGE_TTL * 1000,
              attestation: "none",
              // any authenticator, but only what login can use: it names no credential and demands the PIN or biometrics
              authenticatorSelection: { residentKey: "required", userVerification: "required" },
              excludeCredentials: creds.map((id) => ({ id, type: "public-key" })),
            },
          };
        },
      },
    },

    verify: {
      post: {
        description: "Save WebAuthn credential after registration",
        access: Access.USER,
        requireStepUp: true,
        input: s.object({
          token:             s.string(),
          credentialId:      s.string(),
          clientDataJSON:    s.string(),
          attestationObject: s.string(),
          name:              s.optional(s.string()),
        }),
        execute: async ({ token, credentialId, clientDataJSON, attestationObject, name }: any, ctx: Ctx) => {
          const db     = ctx.app.db;
          const stored = await consumeChallenge(db, token, "register");
          if (!stored)                      return { ok: false, error: "challenge_expired" };
          if (stored.usr_id !== ctx.userId) return { ok: false, error: "user_mismatch" };

          const rpId = await getRpId(ctx.app);
          const expectedOrigin = await expectedOrigins(ctx, rpId);
          let verification: Awaited<ReturnType<typeof verifyRegistrationResponse>>;
          try {
            verification = await verifyRegistrationResponse({
              response: {
                id: credentialId, rawId: credentialId,
                response: { clientDataJSON, attestationObject },
                type: "public-key",
                clientExtensionResults: {},
              },
              expectedChallenge: stored.challenge,
              expectedOrigin,
              expectedRPID: rpId,
              requireUserVerification: true,
            });
          } catch {
            return { ok: false, error: "verification_failed" };
          }

          if (!verification.verified || !verification.registrationInfo) {
            return { ok: false, error: "verification_failed" };
          }

          const { credential, aaguid } = verification.registrationInfo;
          const credId = credential.id;

          if (await db.one`SELECT id FROM webauthn_credential WHERE credential_id = ${credId}`) {
            return { ok: false, error: "already_registered" };
          }

          const t = unixTime();
          await db.table("webauthn_credential").insert({
            usr_id: ctx.userId,
            credential_id: credId,
            public_key: b64url(credential.publicKey),
            sign_count: credential.counter,
            aaguid: aaguid ?? "",
            name: String(name ?? "Authenticator"),
            created: t, last_used: t,
          });
          return { ok: true };
        },
      },
    },
  },

  login: {
    challenge: {
      post: {
        description: "Request WebAuthn login challenge",
        access: Access.PUBLIC,
        execute: async (_: unknown, ctx: Ctx) => {
          const rpId = await getRpId(ctx.app);
          const challenge = randB64(32);
          const token = await storeChallenge(ctx.app.db, challenge, 0, "login");
          return {
            token,
            publicKey: { rpId, challenge, timeout: CHALLENGE_TTL * 1000, userVerification: "required" },
          };
        },
      },
    },

    verify: {
      post: {
        description: "Verify WebAuthn login and create session",
        access: Access.PUBLIC,
        input: assertionInput,
        execute: async ({ token, credentialId, clientDataJSON, authenticatorData, signature }: any, ctx: Ctx) => {
          const db = ctx.app.db;
          const stored = await consumeChallenge(db, token, "login");
          if (!stored) return { ok: false, error: "challenge_expired" };

          const r = await verifyAssertion(ctx, { credentialId, clientDataJSON, authenticatorData, signature }, stored.challenge);
          if (!r.ok) {
            ctx.app.fire("suspicious", { ctx, weight: 2, reason: "webauthn login verification failed" }).catch(() => {});
            return r;
          }

          const usrId = Number(r.cred.usr_id);
          await db.table("webauthn_credential").update(r.cred.id, { sign_count: r.newCounter, last_used: unixTime() });

          const missing = await proof(ctx, "webauthn", usrId);
          if (!missing) return { ok: true };
          // what would finish the login, or nothing to offer = nothing helps
          return missing.length ? { ok: false, missing } : { ok: false, error: "user_inactive" };
        },
      },
    },
  },

  confirm: {
    challenge: {
      post: {
        description: "Step-up challenge — confirm the identity the request has established",
        access: Access.IDENTIFIED, // also the second factor of a login under way
        execute: async (_: unknown, ctx: Ctx) => {
          const db  = ctx.app.db;
          const usrId = identified(ctx);
          const challenge = randB64(32);
          const [rpId, creds, token] = await Promise.all([
            getRpId(ctx.app),
            db.col`SELECT credential_id FROM webauthn_credential WHERE usr_id = ${usrId}`,
            storeChallenge(db, challenge, usrId, "confirm"),
          ]);
          return {
            token,
            publicKey: {
              rpId, challenge,
              timeout: CHALLENGE_TTL * 1000,
              userVerification: "required",
              allowCredentials: creds.map((id) => ({ id, type: "public-key" })),
            },
          };
        },
      },
    },

    verify: {
      post: {
        description: "Verify a confirmation — a fresh proof in the session, or the factor a login was missing",
        access: Access.IDENTIFIED,
        input: assertionInput,
        execute: async ({ token, credentialId, clientDataJSON, authenticatorData, signature }: any, ctx: Ctx) => {
          const db     = ctx.app.db;
          const usrId  = identified(ctx);
          const stored = await consumeChallenge(db, token, "confirm");
          if (!stored)                   return { ok: false, error: "challenge_expired" };
          if (stored.usr_id !== usrId)   return { ok: false, error: "user_mismatch" };

          const r = await verifyAssertion(ctx, { credentialId, clientDataJSON, authenticatorData, signature }, stored.challenge);
          if (!r.ok) return r;
          if (Number(r.cred.usr_id) !== usrId) return { ok: false, error: "user_mismatch" };

          await db.table("webauthn_credential").update(r.cred.id, { sign_count: r.newCounter, last_used: unixTime() });
          if (await proof(ctx, "webauthn", usrId)) return { ok: false, error: "no_session_to_confirm" };
          return { ok: true };
        },
      },
    },
  },

  credentials: {
    get: {
      description: "List own WebAuthn credentials",
      access: Access.USER,
      execute: async (_: unknown, ctx: Ctx) => {
        const rows = await ctx.app.db.query`SELECT id, credential_id, name, aaguid, created, last_used FROM webauthn_credential WHERE usr_id = ${ctx.userId} ORDER BY created DESC`;
        return rows.map((r) => ({ id: r.id, credentialId: r.credential_id, name: r.name, aaguid: r.aaguid, created: r.created, lastUsed: r.last_used }));
      },
    },
  },

  credential: {
    ":credId": {
      paramSchema: s.number(),
      delete: {
        description: "Delete WebAuthn credential (own or as superuser)",
        access: Access.USER,
        requireStepUp: true,
        execute: async ({ credId }: any, ctx: Ctx) => {
          const usrId = await ctx.app.db.one`SELECT usr_id FROM webauthn_credential WHERE id = ${credId}`;
          if (usrId == null) return { ok: false, error: "not_found" };
          if (Number(usrId) !== ctx.userId && !ctx.user?.superuser) throw new AccessError();
          await ctx.app.db.table("webauthn_credential").delete(credId);
          return { ok: true };
        },
      },
    },
  },

};

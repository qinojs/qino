import { test } from "node:test";
import { createHash } from "node:crypto";
import { b64url, Db, Output, unixTime } from "@qino/qino";
import { assert, assertEquals, assertStringIncludes, fakeT, testContext } from "@qino/qino/tests";

import dbSchema from "../dbschema.json" with { type: "json" };
import { api } from "../api.ts";
import { authorize, metadata, register, resourceMetadata, token } from "../mod.ts";
import { consume, mint, verify } from "../lib/tokens.ts";

import type { ApiNode, Ctx } from "@qino/qino";

const REDIRECT = "https://client.test/callback";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = b64url(new Uint8Array(createHash("sha256").update(VERIFIER).digest()));

async function makeDb() {
  const db = new Db("sqlite::memory:");
  await db.migrate(dbSchema);
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL,
    active INTEGER NOT NULL, superuser INTEGER NOT NULL, pw TEXT NOT NULL)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "user@qino.test", active: 1, superuser: 0, pw: "" });
  await db.table("oauth_client").insert({ id: "1", name: "Demo Client", redirect_uris: REDIRECT, created: unixTime() });
  return db;
}

type CtxInit = {
  path: string;
  query?: Record<string, string>;
  form?: Record<string, string>;
  json?: unknown;
  userId?: number;
};

function makeCtx(db: Db, init: CtxInit) {
  const url = new URL("http://qino.test/" + init.path);
  for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
  let csrf = "csrf-test";
  return testContext({
    url: url.href,
    method: init.form || init.json !== undefined ? "POST" : "GET",
    body: init.json !== undefined ? JSON.stringify(init.json) : init.form ? new URLSearchParams(init.form) : undefined,
    headers: init.json !== undefined ? { "content-type": "application/json" } : undefined,
    sess: { data: { core: { userId: () => init.userId ?? 0, csrfToken: (v?: string) => (v !== undefined && (csrf = v), csrf) } } },
    app: { db, t: fakeT, settings: { oauth_server: {} } },
  });
}

/** Every endpoint signals via a thrown `Output`; capture it the way the app does — a bare signal
 *  carries no answer, that one sits on ctx.res (a document the app renders). */
async function run(handler: (ctx: Ctx) => Promise<never>, init: Ctx | Promise<Ctx>) {
  const ctx = await init;
  try {
    await handler(ctx);
  } catch (e) {
    if (!(e instanceof Output)) throw e;
    const body = e.body ?? (ctx.res.hasHtml ? ctx.res.html.render() : ctx.res.body);
    return { status: e.status === 200 ? ctx.res.status : e.status, text: String(body ?? ""), headers: e.buildHeaders() };
  }
  throw new Error("expected an Output signal");
}

const json = (res: { text: string }) => JSON.parse(res.text);
const location = (res: { headers: Headers }) => new URL(res.headers.get("Location")!);

const authQuery = (over: Record<string, string> = {}) => ({
  response_type: "code",
  client_id: "1",
  redirect_uri: REDIRECT,
  code_challenge: CHALLENGE,
  code_challenge_method: "S256",
  state: "xyz",
  ...over,
});

const codeForm = (code: string, over: Record<string, string> = {}) =>
  ({ grant_type: "authorization_code", code, client_id: "1", redirect_uri: REDIRECT, code_verifier: VERIFIER, ...over });

/** Consent → code: the happy path every client walks. */
async function grantCode(db: Db) {
  const res = await run(authorize, makeCtx(db, {
    path: "authorize",
    query: authQuery(),
    form: { oauth_consent: "1", csrfToken: "csrf-test" },
    userId: 1,
  }));
  assertEquals(res.status, 302);
  assertEquals(location(res).searchParams.get("state"), "xyz");
  return location(res).searchParams.get("code")!;
}

test("oauth_server: metadata describes the mounted app", async () => {
  const ctx = await makeCtx(await makeDb(), { path: ".well-known/oauth-authorization-server" });
  const m = await metadata(ctx);
  assertEquals(m.issuer, "http://qino.test");
  assertEquals(m.authorization_endpoint, "http://qino.test/authorize");
  assertEquals(m.token_endpoint, "http://qino.test/token");
  assertEquals(m.registration_endpoint, "http://qino.test/register");
  assertEquals(m.code_challenge_methods_supported, ["S256"]);
  assertEquals(m.token_endpoint_auth_methods_supported, ["none"]);
  assertEquals(resourceMetadata(ctx), { resource: "http://qino.test", authorization_servers: ["http://qino.test"] });
});

test("oauth_server: dynamic registration accepts https and loopback only", async () => {
  const db = await makeDb();
  const ok = await run(register, makeCtx(db, { path: "register", json: { client_name: "Demo Client", redirect_uris: [REDIRECT] } }));
  assertEquals(ok.status, 201);
  assertEquals(json(ok).redirect_uris, [REDIRECT]);
  assertEquals(json(ok).token_endpoint_auth_method, "none");
  assert(await db.row`SELECT id FROM oauth_client WHERE id = ${json(ok).client_id}`);

  const local = await run(register, makeCtx(db, { path: "register", json: { redirect_uris: ["http://127.0.0.1:8123/cb"] } }));
  assertEquals(local.status, 201);

  const bad = await run(register, makeCtx(db, { path: "register", json: { redirect_uris: ["http://evil.test/cb"] } }));
  assertEquals(bad.status, 400);
  assertEquals(json(bad).error, "invalid_redirect_uri");

  // the list is stored newline-separated: a newline would smuggle in a second, unchecked uri
  const smuggled = await run(register, makeCtx(db, { path: "register", json: { redirect_uris: [REDIRECT + "\nhttp://evil.test/cb"] } }));
  assertEquals(smuggled.status, 400);
  assertEquals(json(smuggled).error, "invalid_redirect_uri");
});

test("oauth_server: authorize refuses unknown clients and unregistered redirect_uris", async () => {
  const db = await makeDb();
  const unknown = await run(authorize, makeCtx(db, { path: "authorize", query: authQuery({ client_id: "nope" }) }));
  assertEquals(unknown.status, 400);
  assertStringIncludes(unknown.text, "Unknown client_id");

  const wrong = await run(authorize, makeCtx(db, { path: "authorize", query: authQuery({ redirect_uri: "https://evil.test/cb" }) }));
  assertEquals(wrong.status, 400);
  assertStringIncludes(wrong.text, "not registered");
});

test("oauth_server: protocol errors go back to the authentic client", async () => {
  const db = await makeDb();
  const noPkce = await run(authorize, makeCtx(db, { path: "authorize", query: authQuery({ code_challenge: "", code_challenge_method: "" }) }));
  assertEquals(noPkce.status, 302);
  assertEquals(location(noPkce).origin + location(noPkce).pathname, REDIRECT);
  assertEquals(location(noPkce).searchParams.get("error"), "invalid_request");
  assertEquals(location(noPkce).searchParams.get("state"), "xyz");

  const denied = await run(authorize, makeCtx(db, { path: "authorize", query: authQuery(), form: { oauth_deny: "1" }, userId: 1 }));
  assertEquals(location(denied).searchParams.get("error"), "access_denied");
});

test("oauth_server: authorize asks for the core login, then for consent", async () => {
  const db = await makeDb();
  const guest = await makeCtx(db, { path: "authorize", query: authQuery() });
  const anon = await run(authorize, guest);
  assertEquals(anon.status, 200);
  assertEquals(guest.res.headers.get("X-Frame-Options"), "SAMEORIGIN");
  assertStringIncludes(anon.text, "name=core_login"); // the core logs the user in — this module never sees a password
  assertStringIncludes(anon.text, "Demo Client wants to access your account");

  const ctx = await makeCtx(db, { path: "authorize", query: authQuery(), userId: 1 });
  const consent = await run(authorize, ctx);
  assertStringIncludes(consent.text, "name=oauth_consent");
  assertEquals(ctx.res.headers.get("X-Frame-Options"), "SAMEORIGIN");
  assertStringIncludes(consent.text, "user@qino.test");
});

test("oauth_server: consent needs a valid form token", async () => {
  const db = await makeDb();
  const res = await run(authorize, makeCtx(db, {
    path: "authorize",
    query: authQuery(),
    form: { oauth_consent: "1", csrfToken: "wrong" },
    userId: 1,
  }));
  assertEquals(res.status, 400);
  assertStringIncludes(res.text, "form token");
});

test("oauth_server: code exchange verifies PKCE and yields a usable access token", async () => {
  const db = await makeDb();
  const code = await grantCode(db);
  assert(code);

  const res = await run(token, makeCtx(db, { path: "token", form: codeForm(code) }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Cache-Control"), "no-store");
  const body = json(res);
  assertEquals(body.token_type, "Bearer");
  assertEquals(body.expires_in, 3600);
  assert(body.access_token.startsWith("qo_"));

  const app = { db } as never;
  assertEquals(Number((await verify(app, "access", body.access_token))?.usr_id), 1);
  assertEquals(await verify(app, "access", body.refresh_token), undefined); // a refresh token is no bearer credential
});

test("oauth_server: a code is single-use and bound to verifier, client and redirect_uri", async () => {
  const db = await makeDb();
  const exchange = async (over: Record<string, string>) =>
    run(token, makeCtx(db, { path: "token", form: codeForm(await grantCode(db), over) }));

  const wrongVerifier = await exchange({ code_verifier: "nope" });
  assertEquals(json(wrongVerifier).error, "invalid_grant");
  assertStringIncludes(json(wrongVerifier).error_description, "PKCE");
  assertEquals(json(await exchange({ redirect_uri: "https://evil.test/cb" })).error, "invalid_grant");
  assertEquals(json(await exchange({ client_id: "other" })).error, "invalid_grant");

  const code = await grantCode(db);
  const first = await run(token, makeCtx(db, { path: "token", form: codeForm(code) }));
  assertEquals(first.status, 200);
  const replay = await run(token, makeCtx(db, { path: "token", form: codeForm(code) }));
  assertEquals(replay.status, 400);
  assertEquals(json(replay).error, "invalid_grant");
});

test("oauth_server: refresh rotates the token", async () => {
  const db = await makeDb();
  const app = { db } as never;
  const refresh = await mint(app, { kind: "refresh", clientId: "1", usrId: 1, ttl: 600 });

  const res = await run(token, makeCtx(db, { path: "token", form: { grant_type: "refresh_token", refresh_token: refresh, client_id: "1" } }));
  const body = json(res);
  assert(body.access_token.startsWith("qo_"));
  assert(body.refresh_token !== refresh);
  assertEquals(await verify(app, "refresh", refresh), undefined); // the used one is gone

  const replay = await run(token, makeCtx(db, { path: "token", form: { grant_type: "refresh_token", refresh_token: refresh } }));
  assertEquals(json(replay).error, "invalid_grant");
});

test("oauth_server: unsupported grants and non-POST are rejected", async () => {
  const db = await makeDb();
  const bad = await run(token, makeCtx(db, { path: "token", form: { grant_type: "password" } }));
  assertEquals(json(bad).error, "unsupported_grant_type");
  const get = await run(token, makeCtx(db, { path: "token" }));
  assertEquals(get.status, 405);
});

test("oauth_server: tokens of an inactive user stop working", async () => {
  const db = await makeDb();
  const app = { db } as never;
  const access = await mint(app, { kind: "access", clientId: "1", usrId: 1, ttl: 600 });
  assert(await verify(app, "access", access));
  await db.exec`UPDATE usr SET active = ${false} WHERE id = ${1}`;
  assertEquals(await verify(app, "access", access), undefined);
});

test("oauth_server: expired tokens never verify", async () => {
  const db = await makeDb();
  const app = { db } as never;
  const access = await mint(app, { kind: "access", clientId: "1", usrId: 1, ttl: -1 });
  assertEquals(await verify(app, "access", access), undefined);
});

test("oauth_server: grants list only clients whose tokens still work", async () => {
  const db = await makeDb();
  const grants = async () => (await (api.grants as ApiNode).get!.execute({}, await makeCtx(db, { path: "", userId: 1 })) as { name: string }[]).map((g) => g.name);
  await mint({ db } as never, { kind: "access", clientId: "1", usrId: 1, ttl: 600 });
  assertEquals(await grants(), ["Demo Client"]);
  await db.exec`UPDATE oauth_token SET expires = ${unixTime() - 1}`;
  assertEquals(await grants(), []);
});

test("oauth_server: of two parallel redemptions of one refresh token, only one gets it", async () => {
  const db = await makeDb();
  const app = { db } as never;
  const refresh = await mint(app, { kind: "refresh", clientId: "1", usrId: 1, ttl: 600 });
  const got = await Promise.all([consume(app, "refresh", refresh), consume(app, "refresh", refresh)]);
  assertEquals(got.filter(Boolean).length, 1);
});

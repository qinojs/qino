import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { assert, assertEquals, assertRejects, testContext } from "./deps.ts";
import { attempt, beforeProof, login, loginFromRequest, loginProof, logout, pendingLogin, proofFailed, pwHash, tryLogin } from "../lib/auth/mod.ts";
import { App, Ctx, requestStorage, unixTime } from "../mod.ts";
import { initRequest } from "../lib/ctx/init.ts";
import { addContact } from "../lib/contacts.ts";

test("loginFromRequest: login form requires token", async () => {
  const ctx = await testContext({
    sess: { data: { core: { userId: () => 0, csrfToken: () => "good" } } },
    app: { db: { row: () => { throw new Error("auth should not run"); } } },
    set: { post: { core_login: "", email: "u@example.test", pw: "pw", csrfToken: "bad" } },
  });

  await loginFromRequest(ctx);
  assertEquals(ctx.loginError, undefined);
});

test("loginFromRequest: login form requires POST", async () => {
  const ctx = await testContext({
    method: "PUT",
    sess: { data: { core: { userId: () => 0, csrfToken: () => "good" } } },
    app: { db: { row: () => { throw new Error("auth should not run"); } } },
    set: { post: { core_login: "", email: "u@example.test", pw: "pw", csrfToken: "good" } },
  });

  await loginFromRequest(ctx);
  assertEquals(ctx.loginError, undefined);
});

/** A real app and a request in it. Session writes are fire-and-forget, so they are given the time
 *  they need before the database goes away — otherwise they land on a closed connection. The
 *  session's touch waits 50 ms. */
async function withApp(fn: (app: App, ctx: Ctx) => Promise<void>) {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json"));
  await app.init();
  try {
    await app.db.table("usr").insert({ id: 7, username: "ann@example.test", active: true });
    await app.db.table("client").insert({ id: 1 });
    const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
    ctx.sess = await app.sessions.load();
    ctx.client = app.db.table("client").row("1");
    await requestStorage.run(ctx, () => fn(app, ctx));
  } finally {
    await new Promise((r) => setTimeout(r, 60));
    await app.db.close();
    await fs.remove(app.dir, { recursive: true });
  }
}

test("loginFromRequest: a failed login keeps the current user's remember-me", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("client_usr").insert({ client_id: 1, usr_id: 7, save_login: true });
    ctx.sess.data.core.userId(7);
    const body = new URLSearchParams({ core_login: "", email: "missing@example.test", pw: "wrong", csrfToken: ctx.csrfToken });
    const attempt = await Ctx.create(app, new Request("http://test/", { method: "POST", body }), { appUrl: "/" });
    attempt.sess = ctx.sess;
    attempt.client = ctx.client;

    await loginFromRequest(attempt);
    assertEquals(attempt.loginError, "username");
    assertEquals(await app.db.one`SELECT save_login FROM client_usr WHERE client_id = ${1} AND usr_id = ${7}`, 1);
  });
});

test("loginFromRequest: an expired session signs in again only where the login is remembered", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("client").update(1, { usr_id: 7 });
    await app.db.table("client_usr").insert({ client_id: 1, usr_id: 7, save_login: false });
    const client = await app.db.table("client").rowBy("id", 1); // loaded, as in a request
    const query = app.db.query.bind(app.db);
    let queries = 0;
    app.db.query = ((...args: Parameters<typeof query>) => (queries++, query(...args))) as typeof query;
    await loginFromRequest(ctx);
    assertEquals([client, ctx.userId, queries], [ctx.client, 0, 1]);

    app.db.query = query;
    await app.db.exec`UPDATE client_usr SET save_login = ${true}`;
    await app.db.table("usr").update(7, { pw: await pwHash("secret") }); // without a password nothing is remembered
    await loginFromRequest(ctx);
    assertEquals(ctx.userId, 7);
  });
});

test("loginFromRequest: a remembered client signs in though its row was garbage-collected meanwhile", async () => {
  // deno-lint-ignore no-explicit-any
  const gc = (globalThis as any).Bun?.gc ?? (globalThis as any).gc;
  if (!gc) return; // Node and Deno only with --expose-gc
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await pwHash("secret") });
    await app.db.table("client").update(1, { usr_id: 7 });
    await app.db.table("client_usr").insert({ client_id: 1, usr_id: 7, save_login: true });
    await ctx.client.$read();
    for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, 5)); gc(true); }
    await loginFromRequest(ctx);
    assertEquals(ctx.userId, 7);
  });
});

// logout() empties the very item login() hands to the listeners, so what they get has to be a
// snapshot — otherwise a module carrying something over the login (a shop cart) finds it gone.
test("login: auth:login carries the session as it was before the logout", async () => {
  await withApp(async (app, ctx) => {
    let seen: Record<string, any> | undefined;
    app.on("auth:login", (e) => { seen = e.oldSession; });
    ctx.sess.data.shp3.cartId("42");

    assertEquals(await login(ctx, 7), true);
    assertEquals(seen?.shp3?.cartId, "42");
    assertEquals(ctx.sess.data.shp3.cartId(), undefined); // the new session starts empty
  });
});

/** Declare factors on a running app, the way a linked module's plugin would. */
// deno-lint-ignore no-explicit-any
function linkFactors(app: App, authFactors: any[]) {
  const linked = app.modules.linked();
  // deno-lint-ignore no-explicit-any
  (app.modules as any).linked = () => [...linked, { name: "auth.fake", plugin: { authFactors } }];
}

const totp = { name: "totp", label: "Authenticator app", stepUp: true, has: () => Promise.resolve(true) };
const secretHash = pwHash("secret");

test("login: a second factor asked for parks the login instead of opening a session", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    await app.settings.core.loginTwoFactor(true);
    linkFactors(app, [totp]);

    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "pending");
    assertEquals(ctx.userId, 0); // the password was right and still opens nothing
    assertEquals(pendingLogin(ctx)?.usrId, 7);
    assert(pendingLogin(ctx)?.via.password);

    // the second factor finds the login under way and finishes it
    assertEquals(await loginProof(ctx, totp, 7), undefined);
    assertEquals(ctx.userId, 7);
    assert(Number(ctx.sess.data.core.via.password()) > 0); // both are recorded, each with its own moment
    assert(Number(ctx.sess.data.core.via.totp()) > 0);
    assertEquals(pendingLogin(ctx), undefined); // the rotation took the half login with it
  });
});

test("login: a factor that is two by itself is enough where two are asked for, and still completes a password", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    await app.settings.core.loginTwoFactor(true);
    const passkey = { ...totp, name: "webauthn", label: "Passkey", twoFactor: true };
    linkFactors(app, [passkey, totp]);

    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "pending"); // the password alone is not
    assertEquals(ctx.userId, 0);
    assertEquals(await loginProof(ctx, passkey, 7), undefined);
    assertEquals(ctx.userId, 7);
  });
  await withApp(async (app, ctx) => {
    await app.settings.core.loginTwoFactor(true);
    const passkey = { ...totp, name: "webauthn", label: "Passkey", twoFactor: true };
    linkFactors(app, [passkey, totp]);

    assertEquals(await loginProof(ctx, passkey, 7), undefined);
    assertEquals(ctx.userId, 7);
  });
  await withApp(async (app, ctx) => {
    await app.settings.core.loginTwoFactor(true);
    linkFactors(app, [{ ...totp, second: false }]);
    await app.db.table("usr").update(7, { pw: await secretHash });

    assertEquals((await loginProof(ctx, totp, 7))?.length, 1); // any other one alone still isn't
    assertEquals(ctx.userId, 0);
  });
});

test("login: whoever has no second factor is let in with one — a demand nobody can meet is no protection", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    await app.settings.core.loginTwoFactor(true);
    linkFactors(app, [{ ...totp, has: () => Promise.resolve(false) }]);

    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "");
    assertEquals(ctx.userId, 7);
  });
});

test("login: an account is named by its username, else by one of its e-mail addresses", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").insert({ id: 8, username: "bob", active: true, pw: await secretHash });
    await addContact(app.db, 8, "email", "Bob@Example.test");
    // a username that is someone else's address wins: nobody signs in as another
    await app.db.table("usr").insert({ id: 9, username: "bob@example.test", active: true, pw: await pwHash("other") });

    assertEquals(await tryLogin(ctx, "bob@example.test", "secret"), "password");
    await app.db.table("usr").update(9, { username: "bob9" });
    assertEquals(await tryLogin(ctx, " BOB@example.test ", "secret"), "");
    assertEquals(ctx.userId, 8);
    assertEquals(await tryLogin(ctx, "nobody", "secret"), "username");
  });
});

test("login: wrong passwords buy a growing wait that every factor shares", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });

    for (let i = 0; i < 4; i++) assertEquals(await tryLogin(ctx, "ann@example.test", "wrong"), "password");
    // the fifth is not checked at all — and the right password has to sit out what the wrong ones earned
    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "throttled");
    assertEquals(ctx.userId, 0);
    // the same wait stands in front of every other factor: nobody gets a fresh budget by switching
    await assertRejects(() => beforeProof(app, 7), Error, "Too many attempts");
  });
});

test("attempt: parallel guesses take turns, so the wait stops them as it would one by one", async () => {
  await withApp(async (app) => {
    let checked = 0;
    const guess = () => attempt(app, 7, () => Promise.resolve(void checked++)); // always wrong
    const results = await Promise.allSettled(Array.from({ length: 10 }, guess));
    assertEquals(checked, 4); // the free ones and the one that earns the first wait
    assertEquals(results.filter((r) => r.status === "rejected").length, 6);
    // a check that throws is no guess
    await assertRejects(() => attempt(app, 8, () => Promise.reject(new Error("expired"))), Error, "expired");
    await beforeProof(app, 8);
  });
});

test("login: a half login does not wipe the wait — a known password buys no fresh guesses", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    await app.settings.core.loginTwoFactor(true);
    linkFactors(app, [totp]);

    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "pending");
    for (let i = 0; i < 4; i++) await proofFailed(app, 7); // guesses at the second factor

    // typing the right password again settles nothing: the login it belongs to never finished
    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "throttled");
    await assertRejects(() => beforeProof(app, 7), Error, "Too many attempts");
  });
});

test("login: the pass a lapsed session makes costs the account nothing", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    // what loginFromRequest does on every request of a client that is signed in nowhere
    for (let i = 0; i < 9; i++) assertEquals(await tryLogin(ctx, "ann@example.test"), "password");
    await beforeProof(app, 7); // nothing was typed, so nothing was guessed
    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "");
  });
});

test("login: a proof that lands wipes the wait", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    for (let i = 0; i < 3; i++) assertEquals(await tryLogin(ctx, "ann@example.test", "wrong"), "password");
    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "");
    await beforeProof(app, 7); // whoever got in was not the one being kept out
  });
});

test("login: how the identity was had is recorded, and the rotation drops it", async () => {
  await withApp(async (_app, ctx) => {
    const before = unixTime();
    assertEquals(await login(ctx, 7, "webauthn"), true);
    assert(Number(ctx.sess.data.core.via.webauthn()) >= before);

    // remember-me is recorded like any other way in — the session rotation drops what preceded it
    assertEquals(await login(ctx, 7, "remember"), true);
    assertEquals(ctx.sess.data.core.via.webauthn(), undefined);
    assert(Number(ctx.sess.data.core.via.remember()) >= before);

    assertEquals(await login(ctx, 7), true); // a caller that says nothing records nothing
    assertEquals(ctx.sess.data.core.via(), undefined);
  });
});

// A wrong password and an unknown address weigh the same, or the delay would say which is which.
test("loginFromRequest: a failed login reports the client as suspicious", async () => {
  await withApp(async (app, ctx) => {
    const seen: { weight?: number; reason?: string }[] = [];
    app.on("suspicious", (e) => void seen.push({ weight: e.weight, reason: e.reason }));
    const post = async (email: string, pw: string) => {
      const body = new URLSearchParams({ core_login: "", email, pw, csrfToken: ctx.csrfToken });
      const attempt = await Ctx.create(app, new Request("http://test/", { method: "POST", body }), { appUrl: "/" });
      attempt.sess = ctx.sess;
      attempt.client = ctx.client;
      await loginFromRequest(attempt);
    };

    await post("missing@example.test", "wrong");
    await post("ann@example.test", "wrong");
    assertEquals(seen, [
      { weight: 2, reason: "login failed: username" },
      { weight: 2, reason: "login failed: password" },
    ]);
  });
});

// Anyone knowing an address could otherwise park its owner in front of their own login.
test("tryLogin: a client this user knows is not made to wait", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").row(7).$set({ pw: await pwHash("right") });
    for (let i = 0; i < 6; i++) await proofFailed(app, 7);
    assertEquals(await tryLogin(ctx, "ann@example.test", "wrong"), "throttled");

    await app.db.table("client_usr").insert({ client_id: 1, usr_id: 7 });
    assertEquals(await tryLogin(ctx, "ann@example.test", "right"), "");
  });
});

test("initRequest: a deactivated user's session ends with the next request", async () => {
  await withApp(async (app, ctx) => {
    ctx.sess.data.core.userId(7);
    const request = async () => {
      const next = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
      next.sess = ctx.sess;
      next.client = ctx.client;
      await initRequest(next);
      return next.userId;
    };
    assertEquals(await request(), 7);
    await (await app.db.table("usr").get(7))!.$set({ active: false });
    assertEquals(await request(), 0);
    assertEquals(ctx.sess.data.core.userId(), undefined); // gone from the session, not just ignored
  });
});

/** The session row as the next request reads it. */
const stored = async (app: App, ctx: Ctx) =>
  JSON.parse(String(await app.db.one`SELECT data FROM sess WHERE id = ${ctx.sess.id}`));

test("session: what the next request needs is stored when the call returns", async () => {
  await withApp(async (app, ctx) => {
    await app.db.table("usr").update(7, { pw: await secretHash });
    await app.settings.core.loginTwoFactor(true);
    linkFactors(app, [totp]);

    // the next factor's request finds the parked login
    assertEquals(await tryLogin(ctx, "ann@example.test", "secret"), "pending");
    assertEquals((await stored(app, ctx)).core.pending.usrId, 7);

    // the request retried after a step-up finds the proof
    assertEquals(await loginProof(ctx, totp, 7), undefined);
    await app.db.table("usr").get(ctx.user); // as initRequest does, the row cache is weak
    await app.api.core.password.verify.post({ pw: "secret" });
    assert(Number((await stored(app, ctx)).core.via.password) > 0);

    // and after a logout, the user is gone
    await logout(ctx);
    assertEquals(await stored(app, ctx), {});
  });
});

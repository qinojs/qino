// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals, fakeRender } from "@qino/qino/tests";
import { unixTime } from "@qino/qino";

import { resolveUser } from "../plugin.ts";
import { identity } from "../lib/provider.ts";

const PROVIDER = { name: "github", auto_create: 1, allowed_domains: "" };

/** A database that answers from the two rows a login looks at, and records what it wrote. */
function fakeDb({ link, usr, handle }: { link?: number; usr?: number; handle?: number } = {}) {
  const inserted: Array<[string, Record<string, unknown>]> = [];
  const execs: string[] = [];
  return {
    inserted,
    execs,
    row: () => Promise.resolve(null),
    one: (...a: any[]) => {
      const sql = fakeRender(a[0], a.slice(1))[0];
      return Promise.resolve((sql.includes("oauth_provider_usr") ? link : sql.includes("username") ? handle : usr) ?? null);
    },
    exec: (...a: any[]) => { execs.push(fakeRender(a[0], a.slice(1))[0]); return Promise.resolve({ affectedRows: 1 }); },
    table: (name: string) => ({
      insert: (row: Record<string, unknown>) => { inserted.push([name, row]); return Promise.resolve(99); },
    }),
    transaction: (fn: () => unknown) => Promise.resolve(fn()),
  };
}

const ctxWith = (db: any, userId = 0) => ({ app: { db }, userId }) as any;

/** Nobody signed in, but a login waiting for its second factor — what the round trip answers. */
const ctxPending = (db: any, usrId: number) =>
  ({ app: { db }, userId: 0, sess: { data: { core: { pending: () => ({ usrId, via: {}, time: unixTime() }) } } } }) as any;

const github = (over: Record<string, unknown> = {}) =>
  identity({ id: 4711, email: "kim@example.com", email_verified: true, ...over });

test("auth.oauth: a remembered sub decides, without looking at the e-mail", async () => {
  const db = fakeDb({ link: 7 });
  assertEquals(await resolveUser(ctxWith(db), PROVIDER, github({ email: "" })), 7);
  assertEquals(db.inserted.length, 0); // nothing new to remember
  assertEquals(db.execs.some((s) => s.includes("UPDATE oauth_provider_usr")), true); // last_used
});

test("auth.oauth: an unknown sub falls back to the verified e-mail and is remembered", async () => {
  const db = fakeDb({ usr: 3 });
  assertEquals(await resolveUser(ctxWith(db), PROVIDER, github()), 3);
  assertEquals(db.inserted, [["oauth_provider_usr", { provider: "github", sub: "4711", usr_id: 3, created: db.inserted[0][1].created, last_used: db.inserted[0][1].last_used }]]);
});

test("auth.oauth: a created user keeps the address the provider vouched for as a contact", async () => {
  const db = fakeDb();
  assertEquals(await resolveUser(ctxWith(db), PROVIDER, github()), 99);
  assertEquals(db.inserted.map(([table]) => table), ["usr", "usr_contact", "oauth_provider_usr"]);
  assertEquals(db.inserted[1][1].address, "kim@example.com");
  assertEquals(db.inserted[1][1].main, true); // the first address on a channel is the main one
});

test("auth.oauth: an unverified e-mail is refused", async () => {
  const db = fakeDb();
  assertEquals(await resolveUser(ctxWith(db), PROVIDER, github({ email_verified: false })), 0);
  assertEquals(db.inserted.length, 0);
});

test("auth.oauth: trust_email lets an unflagged e-mail create a new account, never enter an existing one", async () => {
  const facebook = { ...PROVIDER, name: "facebook", trust_email: 1 };
  const fresh = fakeDb();
  assertEquals(await resolveUser(ctxWith(fresh), facebook, github({ email_verified: undefined })), 99);
  assertEquals(fresh.inserted.map(([t]) => t), ["usr", "usr_contact", "oauth_provider_usr"]);
  const taken = fakeDb({ usr: 8 });
  assertEquals(await resolveUser(ctxWith(taken), facebook, github({ email_verified: undefined })), 0);
  assertEquals(taken.inserted.length, 0);
});

test("auth.oauth: auto_create off means an unknown e-mail creates nobody", async () => {
  const db = fakeDb();
  assertEquals(await resolveUser(ctxWith(db), { ...PROVIDER, auto_create: 0 }, github()), 0);
  assertEquals(db.inserted.length, 0);
});

test("auth.oauth: a login handle already taken creates no twin account", async () => {
  const db = fakeDb({ handle: 8 });
  assertEquals(await resolveUser(ctxWith(db), PROVIDER, github()), 0);
  assertEquals(db.inserted.length, 0);
});

test("auth.oauth: signed in, the round trip connects the provider to whoever is here", async () => {
  const db = fakeDb();
  assertEquals(await resolveUser(ctxWith(db, 5), PROVIDER, github({ email: "someone.else@example.com" })), 5);
  assertEquals(db.inserted[0][1].usr_id, 5); // not the account owning that e-mail
});

test("auth.oauth: signed in, an identity linked to someone else is refused, not switched to", async () => {
  const db = fakeDb({ link: 7 });
  assertEquals(await resolveUser(ctxWith(db, 5), PROVIDER, github()), 0);
});

test("auth.oauth: a parked login is finished by a link it already has", async () => {
  const db = fakeDb({ link: 5 });
  assertEquals(await resolveUser(ctxPending(db, 5), PROVIDER, github()), 5);
});

test("auth.oauth: a parked login connects no new provider — the password alone must not add a factor", async () => {
  const db = fakeDb({ usr: 5 });
  assertEquals(await resolveUser(ctxPending(db, 5), PROVIDER, github({ email: "someone.else@example.com" })), 0);
  assertEquals(await resolveUser(ctxPending(db, 5), PROVIDER, github()), 0); // not even with the user's own verified e-mail
  assertEquals(db.inserted.length, 0);
});

test("auth.oauth: a parked login is not finished by an identity belonging to someone else", async () => {
  const db = fakeDb({ link: 7 });
  assertEquals(await resolveUser(ctxPending(db, 5), PROVIDER, github()), 0);
});

test("auth.oauth: allowed_domains rejects a foreign e-mail but spares an existing link", async () => {
  const p = { ...PROVIDER, allowed_domains: "example.com" };
  assertEquals(await resolveUser(ctxWith(fakeDb({ usr: 3 })), p, github({ email: "kim@other.com" })), 0);
  assertEquals(await resolveUser(ctxWith(fakeDb({ link: 7 })), p, github({ email: "" })), 7); // Apple stops sending one
  assertEquals(await resolveUser(ctxWith(fakeDb({ usr: 3 })), { ...p, allowed_domains: "Other.com" }, github({ email: "kim@other.com" })), 3);
});

test("auth.oauth: identity reads the id of both provider kinds", () => {
  assertEquals(identity({ sub: "oidc-1" }).sub, "oidc-1");
  assertEquals(identity({ id: 4711 }).sub, "4711");
  assertEquals(identity({}).sub, ""); // nothing to remember, e-mail stays the only way
  assertEquals([identity({ email_verified: "true" }).verified, identity({ verified: true }).verified, identity({}).verified], [true, true, false]);
  assertEquals([identity({ xms_edov: true }).verified, identity({ xms_edov: false }).verified], [true, false]); // Microsoft
});

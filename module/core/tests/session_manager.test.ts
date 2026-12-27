// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals, assertRejects, testContext } from "./deps.ts";
import { unixTime } from "../lib/util.ts";
import { Session, SessionManager } from "../lib/SessionManager.ts";
import { tokenDigest } from "../lib/crypto.ts";
import { fakeRender } from "./sqlFake.ts";
import { fakeSettings } from "./appFake.ts";

const fakeApp = (db: unknown) => ({ db, settings: fakeSettings() }) as any;

function fakeDb() {
  const calls: Array<[string, unknown[] | undefined]> = [];
  let rowResult: any = null;
  let insertId = 1;
  return {
    calls,
    setRow(row: any) {
      rowResult = row;
    },
    row(...a: any[]) {
      calls.push(fakeRender(a[0], a.slice(1)));
      return rowResult;
    },
    exec(...a: any[]) {
      calls.push(fakeRender(a[0], a.slice(1)));
      return { insertId: insertId++, affectedRows: 1 };
    },
    table(name: string) {
      return {
        insert(values: Record<string, unknown>) {
          calls.push([`INSERT INTO ${name}`, [values]]);
          return Promise.resolve(String(insertId++));
        },
        update(id: unknown, values: Record<string, unknown>) {
          calls.push([`UPDATE ${name}`, [id, values]]);
          return Promise.resolve(String(id));
        },
      };
    },
  };
}

test("SessionManager: load returns existing session when token is known", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: '{"core":{"userId":5}}', access: unixTime() });
  const sessions = new SessionManager(fakeApp(db));

  const res = await sessions.load("token-1");
  assertEquals(res.token, "token-1");
  assertEquals(db.calls[0][1], [tokenDigest("token-1")]); // looked up by its digest
  assertEquals(res.id, "7");
  assertEquals(res.isNew, false);
  assertEquals(res.data.core.userId(), 5);
});

test("SessionManager: load creates session without valid cookie", async () => {
  const db = fakeDb();
  const sessions = new SessionManager(fakeApp(db));

  const res = await sessions.load();
  assertEquals(res.id, "1");
  assertEquals(res.isNew, true);
  assertEquals(res.token.length > 10, true);
  assertEquals(db.calls[0][0], "INSERT INTO sess");
  const values = db.calls[0][1]?.[0] as Record<string, unknown>;
  assertEquals(values.token, tokenDigest(res.token)); // the cookie value is never stored
  assertEquals(values.access, values.time);
  assertEquals(values.data, "{}");
});

test("SessionManager: regenerateId resets an existing session", async () => {
  const db = fakeDb();
  db.setRow({ id: 9 });
  const sessions = new SessionManager(fakeApp(db));

  const res = await sessions.regenerateId("old-token");
  assertEquals(res.id, "9");
  assertEquals(res.isNew, true);
  assertEquals(db.calls[1][0], "UPDATE sess");
  const [id, values] = db.calls[1][1] as [unknown, Record<string, unknown>];
  assertEquals(id, 9);
  assertEquals(db.calls[0][1], [tokenDigest("old-token")]);
  assertEquals(values.token, tokenDigest(res.token));
  assertEquals(values.data, "{}");
});

test("SessionManager: setCookieIfNew uses __Secure- prefix on sub-path mounts", async () => {
  const sessions = new SessionManager(fakeApp(fakeDb()));
  const ctx = await testContext({ url: "https://qino.test/app/", appUrl: "/app/", sess: { token: "token", isNew: true } });

  sessions.setCookieIfNew(ctx);
  assertEquals(ctx.res.headers.get("Set-Cookie"), "__Secure-qinoSess=token; Path=/app/; HttpOnly;SameSite=Lax; Secure");
});

test("SessionManager: setCookieIfNew uses __Host- prefix at root", async () => {
  const sessions = new SessionManager(fakeApp(fakeDb()));
  const ctx = await testContext({ url: "https://qino.test/", sess: { token: "token", isNew: true } });

  sessions.setCookieIfNew(ctx);
  assertEquals(ctx.res.headers.get("Set-Cookie"), "__Host-qinoSess=token; Path=/; HttpOnly;SameSite=Lax; Secure");
});

test("SessionManager: setCookieIfNew sends a plain cookie on http: requests", async () => {
  const sessions = new SessionManager(fakeApp(fakeDb()));
  const ctx = await testContext({ url: "http://qino.test/", sess: { token: "token", isNew: true } });

  sessions.setCookieIfNew(ctx);
  assertEquals(ctx.res.headers.get("Set-Cookie"), "qinoSess=token; Path=/; HttpOnly;SameSite=Lax");
});

test("SessionManager: setCookieIfNew sends the cookie only once per session", async () => {
  const sessions = new SessionManager(fakeApp(fakeDb()));
  const ctx = await testContext({ sess: { token: "token", isNew: true } });

  sessions.setCookieIfNew(ctx);
  sessions.setCookieIfNew(ctx);
  assertEquals(ctx.res.headers.getSetCookie().length, 1);
});

test("Session: touch debounces its own access updates", async () => {
  const db = fakeDb();
  const sess = new Session(db as any, 3, "tok", "{}", false);

  sess.touch(1);
  sess.touch(4);
  await new Promise((resolve) => setTimeout(resolve, 70));

  const updates = db.calls.filter(([sql]) => sql === "UPDATE sess");
  assertEquals(updates.length, 1);
  const [id, values] = updates[0][1] as [unknown, Record<string, unknown>];
  assertEquals(id, "3");
  assertEquals(values.usr_id, 4);
});

test("Session: parallel sessions touch independently", async () => {
  const db = fakeDb();
  const a = new Session(db as any, 1, "a", "{}", false);
  const b = new Session(db as any, 2, "b", "{}", false);

  a.touch(11);
  b.touch(22);
  await new Promise((resolve) => setTimeout(resolve, 70));

  const updates = db.calls.filter(([sql]) => sql === "UPDATE sess");
  assertEquals(updates.length, 2);
});

test("SessionManager: a session idle past the limit is not resumed", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}", access: unixTime() - 31 * 24 * 60 * 60 }); // past the 30-day default
  const sessions = new SessionManager(fakeApp(db));

  const res = await sessions.load("token-1");
  assertEquals(res.isNew, true); // a fresh session, not the known row
  assertEquals(res.id, "1");
});

test("SessionManager: settings.core.sess.maxIdle overrides the default", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}", access: unixTime() - 60 });
  const app = fakeApp(db);
  app.settings = fakeSettings({ core: fakeSettings({ sess: fakeSettings({ maxIdle: 30 }) }) });

  const res = await new SessionManager(app).load("token-1");
  assertEquals(res.isNew, true);
});

test("SessionManager: an unreadable access time expires the session", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}" }); // no access column -> must not read as "still fresh"
  const res = await new SessionManager(fakeApp(db)).load("token-1");
  assertEquals(res.isNew, true);
});

test("SessionManager: parallel and repeated loads share one SELECT and one session", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}", access: unixTime() });
  const sessions = new SessionManager(fakeApp(db));
  const [a, b] = await Promise.all([sessions.load("token-1"), sessions.load("token-1")]);
  assertEquals(a === b, true);
  assertEquals(await sessions.load("token-1") === a, true);
  assertEquals(db.calls.length, 1);
});

test("SessionManager: a cached session still expires", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}", access: unixTime() });
  const sessions = new SessionManager(fakeApp(db));
  const sess = await sessions.load("token-1");
  sess.access -= 31 * 24 * 60 * 60;
  assertEquals((await sessions.load("token-1")).isNew, true);
});

test("SessionManager: a failed load is not cached", async () => {
  const db = fakeDb(), { row } = db;
  const sessions = new SessionManager(fakeApp(db));
  db.row = () => { throw new Error("db down"); };
  await assertRejects(() => sessions.load("token-1"));
  db.row = row;
  db.setRow({ id: 7, data: "{}", access: unixTime() });
  assertEquals((await sessions.load("token-1")).id, "7");
});

test("SessionManager: visits without a cookie don't push sessions out of the cache", async () => {
  const db = fakeDb();
  db.setRow({ id: 7, data: "{}", access: unixTime() });
  const sessions = new SessionManager(fakeApp(db));
  const sess = await sessions.load("token-1");
  for (let i = 0; i < 1001; i++) await sessions.load();
  assertEquals(await sessions.load("token-1") === sess, true);
});

test("SessionManager: revoke also ends a session loaded while it runs", async () => {
  const db = fakeDb(), { exec } = db;
  db.setRow({ id: 7, data: "{}", access: unixTime(), usr_id: 5 });
  const sessions = new SessionManager(fakeApp(db));
  db.exec = (...a: any[]) => {
    sessions.load("token-1"); // reads the row before it is gone
    return new Promise((done) => setTimeout(() => { db.setRow(null); done(exec(...a)); }, 5)) as any;
  };
  await sessions.revoke(5);
  assertEquals((await sessions.load("token-1")).isNew, true);
});

test("SessionManager: regenerateId ends the old token", async () => {
  const db = fakeDb();
  db.setRow({ id: 9, data: "{}", access: unixTime() });
  const sessions = new SessionManager(fakeApp(db));
  await sessions.load("old-token");
  await sessions.regenerateId("old-token");
  db.setRow(null);
  assertEquals((await sessions.load("old-token")).isNew, true);
});

test("Session: values set one after the other are all kept", async () => {
  const db = fakeDb();
  const sess = new Session(db as any, 1, "tok", "{}", false);
  await sess.data.a(1);
  await sess.data.b(2);
  assertEquals(sess.data.b(), 2);
  await sess.data.c(3);
  assertEquals(db.calls.at(-1), ["UPDATE sess", ["1", { data: '{"a":1,"b":2,"c":3}' }]]);
});

import { test } from "node:test";
import { Db, requestStorage } from "@qino/qino";
import { assertEquals, assertRejects, assertStringIncludes, contactDbSchema, fakeT, testContext } from "@qino/qino/tests";

import nodeApi from "../nodeApi.ts";
import { adoptUsername, backendDashboardWidget, backendRowWidget, cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

import type { App } from "@qino/qino";

const { name, dependencies } = manifest;

test("cms.backend.users: metadata and cms export are wired", () => {
  assertEquals(name, "cms.backend.users");
  assertEquals(dependencies, ["cms.backend"]);
  assertEquals(typeof cms.node.api, "function");
  assertEquals(cms.node.settingsSchema.properties.allow_login_as.type, "boolean");
  assertEquals(typeof cms.node.parts.list, "function");
  assertEquals(typeof cms.node.parts.contacts, "function");
});

test("cms.backend.users: dashboard widget renders counts and recent logins", async () => {
  const oneValues = [7, 5];
  const app = {
    db: {
      one: () => oneValues.shift(),
      query: () => Promise.resolve([{ id: 3, username: "user@example.test", access: 1700000000 }]),
    },
    t: fakeT,
  } as unknown as Parameters<typeof backendDashboardWidget>[0];
  const page = { url: () => Promise.resolve("/backend/users") } as never;
  const out = String(await backendDashboardWidget(app, page));
  assertEquals(out.includes("Total:<td>7"), true);
  assertEquals(out.includes("Active:<td>5"), true);
  assertStringIncludes(out, `<a href="/backend/users?id=3">user@example.test</a>`); // each login links to its user
  assertEquals(out.includes("2023-11-14T22:13:20.000Z"), true);
});

test("cms.backend.users: empty password save is ignored", async () => {
  let saved: Record<string, unknown> | undefined;
  const usr = {
    superuser: false,
    $set: (values: Record<string, unknown>) => { saved = values; },
  };
  const ctx = await testContext();
  const node = {
    access: () => 2,
    app: { db: { table: () => ({ get: () => usr, row: () => usr }) } },
  };

  const res = await requestStorage.run(ctx, () =>
    nodeApi(node as any, { save: 1, name: "pw", value: "" })
  );

  assertEquals(res, false);
  assertEquals(saved, undefined);
});

test("cms.backend.users: read access to the page is enough to use it", async () => {
  let saved: Record<string, unknown> | undefined;
  const usr = { superuser: false, $set: (values: Record<string, unknown>) => { saved = values; } };
  const ctx = await testContext();
  const node = { access: () => 1, app: { db: { table: () => ({ get: () => usr, row: () => usr }) } } };

  await requestStorage.run(ctx, () => nodeApi(node as any, { save: 1, name: "given_name", value: "Ann" }));

  assertEquals(saved, { given_name: "Ann" });
});

test("a username that is no address is a login handle, not a failure", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate(contactDbSchema);
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "hans" });
  await db.table("usr").insert({ username: "eva@qino.test" });
  const app = { db } as unknown as App;

  await adoptUsername(app, 1, "hans");
  await adoptUsername(app, 2, "eva@qino.test");
  assertEquals(await db.col`SELECT usr_id FROM usr_contact WHERE type = ${"email"}`, [2]);
  assertEquals(await db.one`SELECT main FROM usr_contact WHERE usr_id = ${2}`, 1);
  await db.close();
});

test("how a user signs in, as a card on other pages, links to where it is changed", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate(contactDbSchema);
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, active INTEGER, superuser INTEGER)`;
  await db.query`CREATE TABLE grp (id INTEGER PRIMARY KEY, name TEXT)`;
  await db.query`CREATE TABLE usr_grp (usr_id INTEGER, grp_id INTEGER)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "<eva>", active: 1, superuser: 0 });
  await db.query`INSERT INTO grp VALUES (1, 'admin')`;
  await db.query`INSERT INTO usr_grp VALUES (1, 1)`;
  await adoptUsername({ db } as unknown as App, 1, "eva@qino.test");
  const app = { db, t: fakeT } as unknown as App;
  const page = { url: () => Promise.resolve("/backend/users") } as never;
  const out = await backendRowWidget.usr(app, 1, page);
  assertEquals(out && out.title, "Login"); // one user: not the page's name, "Users"
  const card = String(out && out.body);
  assertStringIncludes(card, `<a href="/backend/users?id=1">&lt;eva&gt;</a>`);
  assertStringIncludes(card, "eva@qino.test");
  assertStringIncludes(card, "<td>admin");
  assertEquals(await backendRowWidget.usr(app, 2, page), "");
  await db.close();
});

test("cms.backend.users: the list shows each user's main address beside the login handle", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate(contactDbSchema);
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, given_name TEXT, family_name TEXT,
    organization TEXT, active INTEGER, superuser INTEGER DEFAULT 0)`;
  await db.query`CREATE TABLE sess (usr_id INTEGER, access INTEGER)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "hans", given_name: "Hans", active: 1 });
  await db.table("usr").insert({ username: "eva", given_name: "Eva", active: 1 });
  await db.table("usr_contact").insert({ type: "email", address: "old@qino.test", usr_id: 1, main: false, created: 1 });
  await db.table("usr_contact").insert({ type: "email", address: "hans@qino.test", usr_id: 1, main: true, created: 2 });
  const ctx = await testContext({ app: { db, t: fakeT } as never });
  const out = String(await requestStorage.run(ctx, () => cms.node.parts.list(null as never, { ctx, vars: {} })));
  assertStringIncludes(out, '<a href="mailto:hans@qino.test">hans@qino.test</a>');
  assertEquals(out.includes("old@qino.test"), false);
  assertStringIncludes(out, "<td> hans\n"); // the handle is no link

  // the search finds part of an address, and a phone number however it is written
  await db.table("usr_contact").insert({ type: "phone", address: "+41791234567", usr_id: 2, main: true, created: 3 });
  const found = async (search: string) => [...String(await requestStorage.run(ctx, () =>
    cms.node.parts.list(null as never, { ctx, vars: { search } }))).matchAll(/itemid=(\d+)/g)].map((m) => Number(m[1]));
  assertEquals(await found("old@qino"), [1]);
  assertEquals(await found("079 123 45 67"), [2]);
  assertEquals(await found("+41 79 123"), [2]);
  assertEquals(await found("nobody"), []);
});

test("cms.backend.users: what opens a way into an account needs a fresh proof", async () => {
  const saved: unknown[] = [];
  const usr = { active: true, superuser: false, $id: 1, $set: (values: unknown) => { saved.push(values); } };
  const ctx = await testContext({ set: { statelessAuth: true, user: { superuser: true } } }); // a token proves no person is present
  const node = { settings: { allow_login_as: () => true }, app: { db: { table: () => ({ get: () => usr }) } } };
  const call = (vars: unknown) => requestStorage.run(ctx, () => nodeApi(node as any, vars));
  for (const vars of [
    { login_as: 1 }, { contact_add: 1, type: "email", address: "a@qino.test" },
    ...[["pw", "new"], ["superuser", "1"], ["username", "a@qino.test"]].map(([name, value]) => ({ save: 1, name, value })),
  ]) assertEquals((await assertRejects(() => call(vars)) as { code?: string }).code, "step_up_required", JSON.stringify(vars));
  assertEquals(saved, []);
  assertEquals(await call({ save: 1, name: "given_name", value: "Ann" }), 1);
});

test("cms.backend.users: logging in as an inactive user says why it does not work", async () => {
  const ctx = await testContext({ set: { user: { superuser: true } } });
  const usr = { active: false, superuser: false, $id: 1 };
  const node = { settings: { allow_login_as: () => false }, app: { t: fakeT, db: { table: () => ({ get: () => usr }) } } };
  const result = await requestStorage.run(ctx, () => nodeApi(node as any, { login_as: 1 }));
  assertEquals({ ...result, message: String(result.message) }, { ok: false, message: "This user is inactive." });
});

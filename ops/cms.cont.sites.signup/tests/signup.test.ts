import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { App } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { setTransport } from "@qino/qino/messaging.email";
import { Pool } from "@qino/qino/sites";
import { section } from "@qino/qino/starter.cms";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { NAME } from "../nodeApi.ts";

const root = mkdtempSync(tmpdir() + "/signup-");
const ORIGIN = "http://sites.localhost";
const PW = "a good password";
const pool = new Pool({ dir: root + "/sites", url: "http://*.sites.localhost", max: 4 });
const app = new App({ dir: root + "/app", db: `sqlite:${root}/app/app.sqlite`, trustedProxyHops: 1 });
const outbox: { to: string; text: string }[] = [];
let socket: Awaited<ReturnType<Pool["listen"]>>, nid: number;

before(async () => {
  socket = await pool.listen(root + "/pool.sock");
  app.stores.add(import.meta.resolve("../../../module/store.json")).add("starter.cms");
  app.stores.add(import.meta.resolve("../../store.json")).add(NAME);
  await app.init();
  await app.settings.core.url(ORIGIN + "/");
  await app.settings.sites.socket(root + "/pool.sock");
  const home = (await cms(app).nodesByName("home")).values().next().value!;
  nid = (await section(home, NAME)).id;
  // deno-lint-ignore no-explicit-any
  setTransport(app, { send: (m: any) => (outbox.push({ to: m.recipients[0].address, text: m.content.text }), Promise.resolve({ successful: true })) });
});
after(async () => {
  socket.close();
  await pool.close();
  await app.db.close();
  rmSync(root, { recursive: true, force: true });
});

/** A visitor with a session. */
async function visitor(ip: string) {
  let cookie = "";
  const open = async (url: string): Promise<string> => {
    const res = await app.fetch(new Request(new URL(url, ORIGIN), { headers: { cookie, "x-forwarded-for": ip } }));
    cookie ||= res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const to = res.headers.get("location");
    return to ? open(to) : res.text();
  };
  const page = await open(`/?cmspid=${(await (await cms(app).node(nid)).page()).id}`);
  const token = page.match(/"csrfToken":\s*"([^"]+)"/)![1];
  await new Promise((done) => setTimeout(done, 50)); // the session is saved in the background
  const post = async (vars: unknown) => {
    const res = await app.fetch(new Request(`${ORIGIN}/api/cms/node/${nid}/api`, {
      method: "POST", body: JSON.stringify(vars),
      headers: { cookie, "x-forwarded-for": ip, "x-csrf-token": token, origin: ORIGIN, "content-type": "application/json" },
    }));
    return await res.json() as { ok: boolean; message?: string; url?: string };
  };
  return { page, open, post };
}
const wish = (name: string) => ({ title: `Site ${name}`, name, email: `${name}@example.com`, rules: "1" });
const set = app.settings[NAME];

test("signup: closed by default", async () => {
  const { page, post } = await visitor("1.1.1.1");
  assertStringIncludes(page, "Sign-up is closed");
  assertEquals((await post({ request: { ...wish("early"), pw: PW } })).ok, false);
  await set.open(true); // still: nothing would confirm the address
  assertEquals((await post({ request: { ...wish("early"), pw: PW } })).ok, false);
  await set.open(false);
  assertEquals(await pool.list(), []);
});

test("signup: without mail an invitation makes the site at once", async () => {
  await set.invites("abc, def");
  const { page, post } = await visitor("1.1.1.2");
  assertStringIncludes(page, "name=invite");
  assertStringIncludes(page, "name=pw");
  assertStringIncludes(page, ".sites.localhost");
  assertEquals((await post({ request: { ...wish("guest"), pw: PW, invite: "wrong" } })).message, "This invitation code is not valid.");
  assertEquals((await post({ request: { ...wish("guest"), pw: "short", invite: "def" } })).ok, false);
  assertEquals(await post({ request: { ...wish("guest"), pw: PW, invite: "def" } }), { ok: true, url: "http://guest.sites.localhost/login" });
  assertEquals((await pool.list()).map((s) => [s.name, s.email, s.title]), [["guest", "guest@example.com", "Site guest"]]);
});

test("signup: with mail the link makes the site, once, and asks for the password only then", async () => {
  await app.settings["messaging.email"].address("sites@example.com");
  await set.invites("");
  await set.open(true);
  const me = await visitor("1.1.1.3");
  assertEquals([me.page.includes("name=invite"), me.page.includes("name=pw")], [false, false]);
  assertEquals((await me.post({ request: wish("mine") })).ok, true);
  assertEquals(await pool.check({ name: "mine" }), undefined); // nothing yet
  const { to, text } = outbox.pop()!;
  assertEquals(to, "mine@example.com");
  assertStringIncludes(text, "website mine.sites.localhost:");
  const page = await me.open(text.match(/http:\S+/)![0]); // a mail scanner does this too
  const handle = page.match(/name=handle value="([^"]+)"/)![1];
  assertStringIncludes(page, "data-create");
  assertStringIncludes(page, "mine.sites.localhost");
  assertEquals(await pool.check({ name: "mine" }), undefined);
  assertEquals((await me.post({ create: { handle, pw: "short" } })).ok, false);
  assertEquals((await me.post({ create: { handle, pw: PW } })).url, "http://mine.sites.localhost/login");
  assertStringIncludes((await me.post({ create: { handle, pw: PW } })).message!, "no longer valid");
  assertEquals(JSON.stringify(await app.db.query`SELECT * FROM ticket`).includes(PW), false);
});

test("signup: bad input, reserved and taken names", async () => {
  for (const [i, change] of [{ name: "a" }, { name: "a.b" }, { name: "admin" }, { name: "mine" }, { title: "" }, { email: "x" }, { rules: "" }].entries()) {
    const { post } = await visitor("2.1.1." + i);
    assertEquals([change, (await post({ request: { ...wish("fine"), ...change } })).ok], [change, false]);
  }
  assertEquals(outbox.length, 0);
});

test("signup: a visitor and an address get a few tries an hour", async () => {
  const { post } = await visitor("3.1.1.1");
  const tries = [];
  for (let i = 0; i < 7; i++) tries.push((await post({ request: wish("many" + i) })).ok);
  assertEquals(tries.filter(Boolean).length, 5);
  outbox.length = 0;
  for (let i = 0; i < 7; i++) await (await visitor("4.1.1." + i)).post({ request: { ...wish("victim" + i), email: "victim@example.com" } });
  assertEquals(outbox.length, 5);
});

test("signup: says so when the sites' process is gone", async () => {
  socket.close();
  await app.settings.sites.socket(root + "/gone.sock");
  const { post } = await visitor("5.1.1.1");
  assertStringIncludes((await post({ request: wish("late") })).message!, "not possible at the moment");
});

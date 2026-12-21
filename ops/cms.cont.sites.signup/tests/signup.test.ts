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
const pool = new Pool({ dir: root + "/sites", url: "http://*.sites.localhost", max: 6 });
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
const wish = (name: string) => ({ title: `Site ${name}`, name, email: `${name}@example.com` });
const set = app.settings[NAME];
/** Some mails go out after the answer. */
async function mailed(n: number) {
  for (let i = 0; i < 200 && outbox.length < n; i++) await new Promise((done) => setTimeout(done, 10));
  assertEquals(outbox.length, n);
}

test("signup: closed by default", async () => {
  const { page, post } = await visitor("1.1.1.1");
  assertStringIncludes(page, "Sign-up is closed");
  assertEquals((await post({ request: { ...wish("early") } })).ok, false);
  await set.open(true); // still: nothing would confirm the address
  assertEquals((await post({ request: { ...wish("early") } })).ok, false);
  await set.open(false);
  assertEquals(await pool.list(), []);
});

test("signup: without mail an invitation makes the site at once", async () => {
  await set.invites("abc, def");
  const { page, post } = await visitor("1.1.1.2");
  assertStringIncludes(page, "name=invite");
  assertEquals(page.includes("type=password"), false);
  assertStringIncludes(page, ".sites.localhost");
  assertEquals((await post({ request: { ...wish("guest"), invite: "wrong" } })).message, "This invitation code is not valid.");
  const { url } = await post({ request: { ...wish("guest"), invite: "def" } });
  assertEquals(url?.split("=")[0], "http://guest.sites.localhost/?sites_enter");
  const inside = await pool.fetch(new Request(url!));
  assertStringIncludes(inside.headers.get("location")!, "#studio-setup");
  assertEquals((await pool.list()).map((s) => [s.name, s.email, s.title]), [["guest", "guest@example.com", "Site guest"]]);
});

test("signup: with mail the link makes the site, once, and only when asked to", async () => {
  await app.settings["messaging.email"].address("sites@example.com");
  await set.invites("");
  await set.open(true);
  const me = await visitor("1.1.1.3");
  assertEquals(me.page.includes("name=invite"), false);
  assertEquals([...me.page.matchAll(/class=-mailbox hidden>.*?data-label="([^"]+)"/g)].map((m) => m[1]), ["Open %", "Open %"]); // sign-up and login
  assertEquals((await me.post({ request: wish("mine") })).ok, true);
  assertEquals(await pool.check({ name: "mine" }), undefined); // nothing yet
  const { to, text } = outbox.pop()!;
  assertEquals(to, "mine@example.com");
  assertStringIncludes(text, `website "mine":`);
  assertEquals(text.includes("mine.sites.localhost"), false); // a mail program would link it
  const page = await me.open(text.match(/http:\S+/)![0]); // a mail scanner does this too
  const handle = page.match(/name=handle value="([^"]+)"/)![1];
  assertStringIncludes(page, "data-send=create");
  assertStringIncludes(page, "mine.sites.localhost");
  assertEquals(await pool.check({ name: "mine" }), undefined);
  assertEquals((await me.post({ create: { handle } })).url?.split("=")[0], "http://mine.sites.localhost/?sites_enter");
  assertStringIncludes((await me.post({ create: { handle } })).message!, "no longer valid");
  await mailed(1);
  assertStringIncludes(outbox.pop()!.text, "website mine.sites.localhost is ready");
});

test("signup: with mail an invitation still makes the site at once, and the mail follows", async () => {
  await set.invites("abc");
  for (const open of [true, false]) {
    await set.open(open);
    const { post } = await visitor("1.1.1.5"), name = `quick-${open}`;
    assertEquals((await post({ request: { ...wish(name), email: "quick@example.com", invite: "abc" } })).url?.split("?")[0], `http://${name}.sites.localhost/`);
    await mailed(1);
    const { to, text } = outbox.pop()!;
    assertEquals(to, "quick@example.com");
    assertStringIncludes(text, `website ${name}.sites.localhost is ready`);
    assertEquals(text.includes("Site quick"), false); // a stranger may have typed it
  }
  await set.invites("");
  await set.open(true);
});

test("signup: an owner gets a login link, for the own sites only", async () => {
  const me = await visitor("1.1.1.6");
  assertStringIncludes(me.page, "data-send=login");
  const known = await me.post({ login: { email: " Quick@example.com" } });
  await mailed(1);
  assertEquals(await me.post({ login: { email: "nobody@example.com" } }), known); // does not tell
  assertEquals((await me.post({ login: { email: "x" } })).message, "Please enter a valid email address.");
  await new Promise((done) => setTimeout(done, 100));
  assertEquals(outbox.length, 1);

  const { to, text } = outbox.pop()!;
  assertEquals(to, "quick@example.com");
  const page = await me.open(text.match(/http:\S+/)![0]); // only looks
  const handle = page.match(/name=handle value="([^"]+)"/)![1];
  assertEquals([...page.matchAll(/name=name value="([^"]+)"/g)].map((m) => m[1]), ["quick-false", "quick-true"]);
  await pool.set({ name: "quick-true", locked: true });
  for (const name of ["mine", "quick-true"]) assertEquals((await me.post({ enter: { handle, name } })).ok, false);
  const { url } = await me.post({ enter: { handle, name: "quick-false" } });
  const inside = await pool.fetch(new Request(url!));
  assertStringIncludes(inside.headers.get("location")!, "#studio-setup");
  assertEquals((await me.post({ enter: { handle, name: "quick-false" } })).ok, false); // once
});

test("signup: the address comes from the title", async () => {
  const { post, open } = await visitor("1.1.1.4");
  const look = async (title: string) => (await post({ name: { title } }) as unknown as { name: string }).name;
  assertEquals(await look("Bäckerei Müller & Söhne"), "baeckerei-mueller-soehne");
  assertEquals([await look("Mine"), await look("Admin"), await look("AB"), await look("日本")], ["mine-2", "admin-2", "website-ab", "website"]);
  assertEquals((await look("x".repeat(300))).length <= 40, true);
  assertEquals(await post({ name: { chosen: "mine" } }), { name: "mine", message: "This address is already taken." } as unknown);
  assertEquals((await post({ request: { title: "Ohne Adresse", email: "ohne@example.com" } })).ok, true);
  assertStringIncludes(outbox.pop()!.text, `website "ohne-adresse":`);

  // the link brings the code, and says nothing about whether it is right
  await app.settings[NAME].open(false);
  await app.settings[NAME].invites("secret");
  const at = `/?cmspid=${(await (await cms(app).node(nid)).page()).id}&invite=`;
  for (const code of ["secret", "guess"]) assertStringIncludes(await open(at + code), `<input type=hidden name=invite value="${code}">`);
  await app.settings[NAME].open(true);
});

test("signup: bad input, reserved and taken names", async () => {
  for (const [i, change] of [{ name: "a" }, { name: "a.b" }, { name: "admin" }, { name: "mine" }, { title: "" }, { email: "x" }].entries()) {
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
  await set.perDay(5);
  for (let i = 0; i < 7; i++) await (await visitor("4.1.1." + i)).post({ request: { ...wish("victim" + i), email: "victim@example.com" } });
  assertEquals(outbox.length, 5);
});

test("signup: says so when the sites' process is gone", async () => {
  socket.close();
  await app.settings.sites.socket(root + "/gone.sock");
  const { post } = await visitor("5.1.1.1");
  assertStringIncludes((await post({ request: wish("late") })).message!, "not possible at the moment");
});

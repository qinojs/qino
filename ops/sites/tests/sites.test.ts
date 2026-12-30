import { after, before, test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { App, Db, runAs, sys } from "@qino/qino";
import { create as createClient } from "@qino/qino/ai.proxy";
import { cms } from "@qino/qino/cms";
import { assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { ask, pack, Pool } from "../mod.ts";
import { dropCache, Intake, limitFiles, MB, Usage } from "../lib/limits.ts";
import { PARTS } from "../lib/owner.ts";

const root = mkdtempSync(tmpdir() + "/sites-");
const dir = root + "/sites/";
const PW = "a good password";
const sent: string[] = [];
const pool = new Pool({
  dir, url: "http://*.sites.localhost:8098", max: 5, mails: 3,
  mail: { address: "sites@example.com", send: (_message, site) => (sent.push(site), Promise.resolve({ successful: true })) },
});
/** The managing app, as far as `ask` needs it. */
const manager = { settings: { sites: { socket: Promise.resolve(root + "/pool.sock") } } } as unknown as App;
let socket: Awaited<ReturnType<Pool["listen"]>>;

/** A browser: keeps cookies per host and follows redirects. */
function browser(of = pool) {
  const jar = new Map<string, Map<string, string>>();
  return async (url: string, init: RequestInit = {}): Promise<{ status: number; text: string; url: string }> => {
    for (let hops = 0; hops < 6; hops++) {
      const { host, origin } = new URL(url);
      const cookies = jar.getOrInsertComputed(host, () => new Map());
      const headers = new Headers(init.headers);
      headers.set("cookie", [...cookies].map((c) => c.join("=")).join("; "));
      if (init.method) headers.set("origin", origin);
      const res = await of.fetch(new Request(url, { ...init, headers }));
      for (const line of res.headers.getSetCookie()) {
        const [, key, value] = line.match(/^([^=]+)=([^;]*)/)!;
        cookies.set(key, value);
      }
      const to = res.headers.get("location");
      if (!to) return { status: res.status, text: await res.text(), url };
      url = new URL(to, url).href;
      init = {};
    }
    throw new Error("too many redirects");
  };
}
async function login(name: string, email: string) {
  const go = browser(), at = pool.url(name);
  const page = await go(at + "login");
  const csrfToken = page.text.match(/name=csrfToken value="([^"]+)"/)![1];
  return { go, at, page: await go(page.url, { method: "POST", body: new URLSearchParams({ csrfToken, email, pw: PW, core_login: "" }) }) };
}
const status = async (name: string) => (await browser()(pool.url(name))).status;
const site = async (name: string) => (await pool.list()).find((s) => s.name === name);
async function read<T>(file: string, fn: (db: Db) => Promise<T>) {
  await using db = new Db(`sqlite:${file}`);
  return await fn(db);
}
/** The owner, let in by the pool; `call` is the CMS API. */
async function owner(name: string, of = pool) {
  const go = browser(of), at = of.url(name);
  const page = await go(of === pool ? await ask(manager, "enter", { name }) as string : await of.enter({ name }));
  const token = page.text.match(/"csrfToken":\s*"([^"]+)"/)![1];
  await new Promise((done) => setTimeout(done, 50)); // the session is saved in the background
  const call = (path: string, method: string, body: unknown) => go(`${at}api/${path}`, {
    method, body: JSON.stringify(body), headers: { "content-type": "application/json", "x-csrf-token": token },
  });
  return { go, at, page, call };
}
const create = (name: string) => ask(manager, "create", { name, title: `Site ${name}`, email: `${name}@example.com`, lang: "de" });

before(async () => {
  socket = await pool.listen(root + "/pool.sock");
  await Promise.all(["one", "two"].map(async (name) => {
    await create(name);
    assertEquals((await (await owner(name)).call("core/password", "PUT", { pw: PW })).status, 200);
  }));
});
after(async () => {
  socket.close();
  await pool.close();
  rmSync(root, { recursive: true, force: true });
});

test("sites: names are DNS labels, and taken once", async () => {
  for (const name of ["ab", "-abc", "abc-", "a--b", "xn--abc", "../one", "a.b", "a/b", ".new-x", "ABC", "a".repeat(41), ""])
    assertEquals([name, await pool.check({ name })], [name, "invalid"]);
  assertEquals(await ask(manager, "check", { name: "one" }), "taken");
  await assertRejects(() => create("one"), Error, "taken");
  const both = await Promise.allSettled([create("race"), create("race")]);
  assertEquals(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  await ask(manager, "remove", { name: "race" });
  await assertRejects(() => ask(manager, "close"), Error, "unknown verb");
});

test("sites: a new owner is let in once, without a password, and is offered one", async () => {
  await pool.prepare();
  const spare = readdirSync(dir).filter((e) => e.startsWith(".new-"));
  assertEquals(spare.length, 1);
  await Promise.all(["new-one", "new-two"].map(create)); // the second finds nothing ready
  assertEquals(existsSync(dir + spare[0]), false);
  const link = await ask(manager, "enter", { name: "new-one" }) as string;
  const { page, go } = await owner("new-one");
  assertEquals([page.status, new URL(page.url).search, new URL(page.url).hash, /"editmode":\s*1/.test(page.text)], [200, "", "#studio-setup", true]);
  const steps = await read(dir + "new-one/site.sqlite", (db) => db.one`SELECT id FROM page WHERE name = 'first-steps'`);
  const { text } = await go(`${pool.url("new-one")}?cmspid=${steps}`);
  assertEquals([text.includes('qcms-mod="cont.my.password"'), text.includes("new-one@example.com")], [true, true]);

  const elsewhere = link.replace("new-one", "new-two");
  for (const [url, inside] of [[elsewhere, false], [link, true], [link, false], [pool.url("new-one") + "?sites_enter=x", false]] as const)
    assertEquals([url, (await browser()(url)).text.includes("name=core_login")], [url, !inside]);
  const known = async (name: string) => read(`${dir}${name}/site.sqlite`, (db) => db.one`SELECT pw FROM usr WHERE username = ${name + "@example.com"}`);
  assertEquals([await known("new-one"), await known("new-two")], ["", ""]);
  // files of the CDN are there for all, and outlive a site
  writeFileSync(dir + "new-one/cache/uncdn/shared.css", "x");
  for (const name of ["new-one", "new-two"]) await ask(manager, "remove", { name });
  assertEquals(readFileSync(dir + "one/cache/uncdn/shared.css", "utf8"), "x");
});

test("sites: a new one has its addresses from the first request on", async () => {
  await create("fresh");
  const { status, url } = await browser()(pool.url("fresh"));
  assertEquals([status, new URL(url).search], [200, ""]);
  await ask(manager, "remove", { name: "fresh" });
});

test("sites: the owner signs in as editor, not as superuser, and only on the own site", async () => {
  const me = await login("one", "one@example.com");
  assertEquals(me.page.status, 200);
  assertEquals([me.page.text.includes("name=core_login"), /"editmode":\s*1/.test(me.page.text)], [false, true]); // led on, and editing
  assertEquals(existsSync(dir + "one/data/starter.cms/superuser.txt"), false);
  assertEquals(readFileSync(dir + "one/site.json", "utf8").includes("fresh"), false);

  const file = dir + "one/site.sqlite";
  assertEquals(await read(file, (db) => db.one`SELECT COUNT(*) FROM usr WHERE superuser = ${true} AND active = ${true}`), 0);
  const shows = async (module: string) => {
    const id = await read(file, (db) => db.one`SELECT basis FROM page WHERE module = ${module}`);
    return (await me.go(`${me.at}?cmspid=${id}`)).text.includes(`qcms-mod="${module.replace(/^cms\./, "")}"`);
  };
  for (const module of ["cms.backend.cms.tree", "cms.backend.users", "cms.backend.config.identity"]) assertEquals([module, await shows(module)], [module, true]);
  for (const module of ["cms.backend.superuser.settings", "cms.backend.superuser.module", "cms.backend.superuser.db.query", "cms.backend.system.health"])
    assertEquals([module, await shows(module)], [module, false]);

  assertStringIncludes((await login("two", "one@example.com")).page.text, "name=core_login");
});

test("sites: the operator signs in as the site's superuser, once, and nobody with a password", async () => {
  const go = browser(), link = await ask(manager, "enter", { name: "one", superuser: true }) as string;
  assertEquals((await go(link)).text.includes("name=core_login"), false);
  const id = await read(dir + "one/site.sqlite", (db) => db.one`SELECT basis FROM page WHERE module = ${"cms.backend.superuser.module"}`);
  assertStringIncludes((await go(`${pool.url("one")}?cmspid=${id}`)).text, 'qcms-mod="backend.superuser.module"');
  assertEquals(await read(dir + "one/site.sqlite", (db) => db.row`SELECT active, pw FROM usr WHERE superuser = ${true} ORDER BY id LIMIT 1`), { active: 1, pw: "" });
  assertEquals((await browser()(link)).text.includes("name=core_login"), true);
});

test("sites: the owner may write pages, but no server code, template or script", async () => {
  await status("two");
  pool.tidy(Date.now() + 3600_000);
  await pool.close();
  await using app = new App({ dir: dir + "two", db: `sqlite:${dir}two/site.sqlite` });
  app.stores.add(import.meta.resolve("../../../module/store.json")).add("starter.cms");
  await app.init();
  const owner = Number(await app.db.one`SELECT id FROM usr WHERE username = ${"two@example.com"}`);
  await runAs(app, owner, "test", async () => {
    const cm = cms(app), home = (await cm.nodesByName("home")).values().next().value!;
    assertEquals(await home.access() >= 2, true);
    assertEquals(await (await cm.layoutPage("cms.layout.studio.1")).access() < 3, true); // 3 may replace the template
    for (const name of ["cms.cont.html", "cms.cont.ts", "cms.cont.dbtable", "cms.backend.superuser.db.query"])
      assertEquals([name, !!app.modules.get(name)], [name, false]);
    await home.text("main", "de", `<p onclick="x()">hallo</p><script>evil()</script><img src=x onerror=evil()>`);
    const out = String(await home.showText("main", "de"));
    assertStringIncludes(out, "hallo");
    assertEquals(/evil|onclick/.test(out), false);
  });
});

test("sites: the owner may insert slideshow, map and blog beside the starter's blocks", async () => {
  const me = await owner("two"), file = dir + "two/site.sqlite";
  const home = await read(file, (db) => db.one`SELECT id FROM page WHERE name = 'home'`);
  const modules = ["cms.cont.slideshow", "cms.cont.map.openstreet", "cms.cont.blog"];
  const xml = `<page><cont name="main" module="cms.cont.flexible">${modules.map((module) => `<cont module="${module}"/>`).join("")}</cont></page>`;
  assertEquals((await me.call(`cms/node/${home}/settings/childXML`, "PUT", { value: xml })).status, 200);
  assertEquals((await me.call(`cms/node/${home}/children`, "POST", { title: "blocks" })).status, 200);
  const id = await read(file, (db) => db.one`SELECT max(basis) FROM page WHERE module = ${modules[2]}`);
  const { text } = await me.go(`${me.at}?cmspid=${id}`);
  for (const module of modules) assertEquals([module, text.includes(`qcms-mod="${module.replace(/^cms\./, "")}"`)], [module, true]);
});

test("sites: every page has the studio layout, which the owner may design; any theme of the CMS, but no other layout", async () => {
  const me = await owner("two"), file = dir + "two/site.sqlite";
  const home = await read(file, (db) => db.one`SELECT id FROM page WHERE name = 'home'`);
  const layouts = await read(file, (db) => db.query`SELECT DISTINCT module FROM page WHERE type = 'p' ORDER BY module`);
  assertEquals(layouts.map((row) => row.module), ["cms.layout.backend", "cms.layout.studio.1", "cms.layout.system"]);
  const { text: shown } = await me.go(`${me.at}?cmspid=${home}`);
  for (const part of ["cms.layout.studio.1/pub/main.css", 'data-nav="top"', 'qcms-name="foot"><nav']) assertStringIncludes(shown.replace(/(qcms-name="foot">)\s*(?:<[^n][^>]*>\s*)*/, "$1"), part);
  const bar = JSON.parse((await me.call(`cms/node/${home}/api`, "POST", { do: "get" })).text);
  assertEquals([!!bar.design, bar.ai, bar.files, bar.sheet.current], [true, false, [], ""]); // files are the operator's, the owner has the checked CSS
  for (const module of ["cms.layout.standard.2", "cms.layout.system"])
    assertEquals([module, (await me.call(`cms/node/${home}/module`, "PUT", { module })).status], [module, 403]);

  const { id, basis } = (await read(file, (db) => db.row`SELECT id, basis FROM page WHERE module = 'cms.backend.cms'`))!;
  const { text } = await me.go(`${me.at}?cmspid=${basis}`);
  const themes = readdirSync(new URL("../../../module/", import.meta.url)).filter((name) => name.startsWith("cms.ui."));
  assertEquals([themes.length > 3, themes.filter((name) => !text.includes(`value="${name}"`))], [true, []]);
  assertEquals((await me.call(`cms/node/${id}/api`, "POST", { ui: "cms.ui.clean" })).status, 200);
  assertStringIncludes((await me.go(`${me.at}?cmspid=${basis}`)).text, "cms.ui.clean/pub/ui.css");
});

test("sites: an operator's module stays shut, and the owner gets none into a page", async () => {
  const me = await owner("two"), file = dir + "two/site.sqlite";
  const home = await read(file, (db) => db.one`SELECT id FROM page WHERE name = 'home'`);
  const modules = ["cms.backend.superuser.module", "cms.backend.system.health", "cms.backend.users"]; // the last one is the owner's
  const call = (path: string, method: string, body: unknown) => me.call("cms/node/" + path, method, body);
  const xml = `<page>${modules.map((module) => `<cont module="${module}"/>`).join("")}</page>`;
  assertEquals((await call(`${home}/settings/childXML`, "PUT", { value: xml })).status, 200);
  const count = () => read(file, (db) => db.one`SELECT COUNT(*) FROM page WHERE module LIKE 'cms.backend.%'`);
  const before = await count();
  assertEquals((await call(`${home}/children`, "POST", { title: "trick" })).status, 200);
  assertEquals(await count(), before);
  const status = await Promise.all(modules.map(async (module) => {
    const id = await read(file, (db) => db.one`SELECT max(id) FROM page WHERE module = ${module}`);
    return (await call(`${id}/api`, "POST", { act: "installPlan" })).status;
  }));
  assertEquals(status.map((s) => s === 200), [false, false, true]);
});

test("sites: one sleeps, and wakes with its content", async () => {
  await status("one");
  assertEquals((await site("one"))?.state, "awake");
  pool.tidy(Date.now() + 3600_000);
  assertEquals((await site("one"))?.state, "asleep");
  const page = await browser()(pool.url("one")); // at once, while it still closes
  assertEquals(page.status, 200);
  assertStringIncludes(page.text, "Site one");
});

test("sites: unknown hosts get nothing, and certificates are only for existing sites", async () => {
  for (const host of ["nothing.sites.localhost", "sites.localhost", "example.com", "a.one.sites.localhost"])
    assertEquals((await pool.fetch(new Request(`http://${host}/`))).status, 404);
  const tls = async (domain: string) => (await pool.fetch(new Request("http://127.0.0.1:8098/tls?domain=" + domain))).status;
  assertEquals(await tls("one.sites.localhost"), 200);
  for (const domain of ["", "nothing.sites.localhost", "example.com", "sites.localhost"]) assertEquals(await tls(domain), 404);
});

test("sites: a copy has the content, but neither sessions nor mails, and goes its own way", async () => {
  const me = await login("one", "one@example.com"); // while it runs
  mkdirSync(dir + "one/data/x", { recursive: true });
  writeFileSync(dir + "one/data/x/file", "content");
  assertEquals(await ask(manager, "copy", { name: "one", to: "one-copy" }), { name: "one-copy", url: pool.url("one-copy") });
  assertEquals(readFileSync(dir + "one-copy/data/x/file", "utf8"), "content");
  assertEquals(await read(dir + "one-copy/site.sqlite", (db) => db.one`SELECT COUNT(*) FROM sess`), 0);

  assertStringIncludes((await browser()(pool.url("one-copy"))).text, "Site one");
  assertEquals((await site("one-copy"))?.mails, 0);
  assertEquals((await me.go(me.at)).text.includes("name=core_login"), false); // the first one's session goes on
  assertEquals((await login("one-copy", "one@example.com")).page.text.includes("name=core_login"), false);
  const secrets = await Promise.all(["one", "one-copy"].map((name) => read(`${dir}${name}/site.sqlite`, async (db) =>
    (await db.query`SELECT * FROM qg_setting`).find((row) => row.offset === "_secret")?.value)));
  assertEquals(secrets.every(Boolean) && secrets[0] !== secrets[1], true);
  await ask(manager, "remove", { name: "one-copy" });
});

test("sites: a packed site runs on its own", async () => {
  await status("one");
  const target = root + "/packed/", tgz = root + "/one.tgz";
  mkdirSync(target + "node_modules/@qino", { recursive: true });
  symlinkSync(fileURLToPath(new URL("../../../", import.meta.url)), target + "node_modules/@qino/qino");
  const chunks = [];
  for await (const chunk of await pack(manager, "one")) chunks.push(chunk);
  writeFileSync(tgz, Buffer.concat(chunks));
  assertEquals((await sys.command("tar", { args: ["-xzf", tgz, "-C", target] })).code, 0);
  assertEquals(readdirSync(dir).filter((e) => e.startsWith(".new-")), []);
  const urls = () => read(target + "one/site.sqlite", (db) => db.query`SELECT url FROM module WHERE url IS NOT NULL`);
  assertEquals((await urls()).every(({ url }) => String(url).startsWith("file:///qino/")), true);

  const { app } = await import(pathToFileURL(target + "one/server.ts").href) as { app: App };
  try {
    assertEquals([...app.modules.failures()], []);
    assertEquals([...PARTS, "cms.ui.clean"].filter((name) => !app.modules.linked(name)), []);
    await app.settings.core.url("http://one.example/");
    let res = await app.fetch(new Request("http://one.example/"));
    while (res.headers.has("location")) res = await app.fetch(new Request(new URL(res.headers.get("location")!, "http://one.example/")));
    assertEquals(res.status, 200);
    assertStringIncludes(await res.text(), "Site one");
  } finally { await app.db.close(); }
  await assertRejects(() => pack(manager, "nothing"), Error, "no site");
});

test("sites: locked, limited, removed", async () => {
  await status("two");
  await ask(manager, "set", { name: "two", locked: true, mb: 5 });
  assertEquals([(await site("two"))?.state, (await site("two"))?.mb, await status("two")], ["asleep", 5, 403]);
  await ask(manager, "set", { name: "two", locked: false, mb: null });
  assertEquals([(await site("two"))?.mb, await status("two")], [250, 200]);
  await assertRejects(() => ask(manager, "set", { name: "two", mails: "many" }), Error, "no number");

  await ask(manager, "remove", { name: "two" });
  assertEquals([await status("two"), existsSync(dir + "two")], [404, false]);
  assertEquals(readdirSync(dir + ".deleted").some((e) => e.startsWith("two-")), true);
  const again = new Pool({ dir, url: "http://*.sites.localhost" });
  assertEquals((await again.list()).map((s) => s.name), ["one"]); // what the disk says
});

test("sites: one that can't start leaves the others alone", async () => {
  await create("broken");
  writeFileSync(dir + "broken/site.sqlite", "not a database, but long enough to look like one".repeat(20));
  assertEquals([await status("broken"), await status("one")], [503, 200]);
  assertEquals((await site("broken"))?.state, "failed");
  rmSync(dir + "broken/site.json");
  assertEquals((await new Pool({ dir, url: "http://*.sites.localhost" }).list()).map((s) => s.name), ["one"]);
});

test("sites: storage is limited, and a refused file leaves nothing behind", async () => {
  const at = root + "/storage/", usage = new Usage();
  await using app = new App({ dir: at, db: `sqlite:${at}site.sqlite` });
  await app.init();
  limitFiles(app, usage, () => 1, "full");
  const data = (n: number, fill: string) => "data:text/plain;base64," + Buffer.alloc(n, fill).toString("base64");
  const file = async () => app.dbFiles.file(Number(await app.db.table("file").insert({})));
  usage.bytes = 1000;
  await (await file()).replaceBy(data(1000, "a"));
  usage.bytes = 1024 * 1024;
  const refused = await (await file()).replaceBy(data(1000, "b")).then(() => undefined, (e) => e);
  assertEquals(refused?.status, 507);
  assertEquals(readdirSync(at + "data/core/file").length, 1);
});

test("sites: big bodies wait for room, half of it is one site's, and small ones pass", async () => {
  const intake = new Intake(10 * MB), open: (() => void)[] = [], began: string[] = [];
  const body = (site: string, mb: number) => intake.run(site, mb * MB, () => (began.push(site), new Promise<void>((done) => open.push(done))));
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const all = [body("a", 4), body("a", 4), body("b", 5), body("c", 4), body("c", 0.01)];
  await settle();
  assertEquals(began, ["a", "b", "c"]); // a's second is over its half, c's big one over the whole
  assertEquals(await intake.run("d", 3 * MB, () => Promise.resolve("in")), undefined); // 8 of 10 wait already
  open.shift()!();
  await settle();
  assertEquals(began, ["a", "b", "c", "a"]);
  while (open.length) { open.shift()!(); await settle(); }
  await Promise.all(all);
  assertEquals(began.length, 5);
  assertEquals(await intake.run("a", 99 * MB, () => Promise.resolve("alone")), "alone"); // too big for its half, but nothing else is there
  await intake.run("a", MB, () => Promise.reject(new Error("no"))).catch(() => {});
  assertEquals(await intake.run("a", 10 * MB, () => Promise.resolve("free")), "free"); // a failure gives its room back
});

test("sites: converted pictures are dropped beyond the limit, other caches stay", async () => {
  const at = root + "/cached/", pictures = at + "cache/core/file/";
  mkdirSync(pictures, { recursive: true });
  writeFileSync(at + "cache/other", "x");
  writeFileSync(pictures + "tf_1", new Uint8Array(2 * MB));
  await dropCache(at, 3);
  assertEquals(existsSync(pictures + "tf_1"), true);
  await dropCache(at, 1);
  assertEquals([existsSync(pictures + "tf_1"), existsSync(at + "cache/other")], [false, true]);
});

test("sites: only so many mails a day", () => {
  const usage = new Usage();
  assertEquals([1, 2, 3, 4].map(() => usage.mail(3)), [true, true, true, false]);
  assertEquals(usage.mail(0), false);
});

test("sites: each gets its AI from the proxy, on a budget kept there; a pack leaves without", async () => {
  const at = root + "/ai/", sitesDir = at + "sites/";
  await using hub = new App({ dir: at + "hub", db: `sqlite:${at}hub/hub.sqlite` });
  hub.stores.add(import.meta.resolve("../../../module/store.json")).add("ai");
  hub.stores.add(import.meta.resolve("../../store.json")).add("ai.proxy");
  await hub.init();
  const url = "http://hub.test/", org = globalThis.fetch;
  const provider_id = await hub.db.table("ai_provider").insert({ name: "models", type: "openrouter", endpoint: "http://models.test" });
  const model_id = await hub.db.table("ai_model").insert({ name: "writer" });
  await hub.db.table("ai_model_provider").insert({ model_id, provider_id, cost_input: 1, cost_output: 1 });
  await hub.db.table("ai_model_capability").insert({ model_id, capability: "text" });
  const said: string[] = [];
  globalThis.fetch = (to, init) => {
    if (String(to).startsWith(url)) return hub.handle(new Request(to as string, init));
    if (!String(to).startsWith("http://models.test")) return org(to, init);
    said.push(String(init!.body));
    return Promise.resolve(Response.json({ choices: [{ message: { content: "<p>Hello</p>" }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 1000 } }));
  };
  const key = await createClient(hub, "sites", { userBudget: .5 });
  const pool = new Pool({ dir: sitesDir, url: "http://*.ai.localhost", ai: { url, key } });
  try {
    await pool.create({ name: "farm", title: "Farm", email: "farm@example.com", lang: "de" });
    assertEquals((await pool.fetch(new Request(pool.url("farm")))).status < 400, true);
    const keyOf = (file: string) => read(file, async (db) => (await db.query`SELECT * FROM qg_setting`).find((row) => String(row.value).includes("sites.farm."))?.value);
    assertEquals(!!await keyOf(sitesDir + "farm/site.sqlite"), true);
    const privacy = await read(sitesDir + "farm/site.sqlite", (db) => db.one`SELECT id FROM page WHERE name = 'privacy'`);
    assertStringIncludes(await (await pool.fetch(new Request(`${pool.url("farm")}?cmspid=${privacy}`))).text(), "Künstliche Intelligenz</h2>");
    const ai = async () => (await pool.list())[0].ai;
    const design = said.length; // the model was asked for a design that suits the title
    assertEquals([design > 0, said[0].includes("Farm"), (await ai())?.budget, (await ai())?.calls], [true, true, .5, design]);
    await pool.set({ name: "farm", ai: 3 });
    assertEquals((await ai())?.budget, 3);
    await assertRejects(() => pool.set({ name: "farm", ai: -1, mb: 1 }), Error, "budget");
    assertEquals((await pool.list())[0].mb, 250); // nothing half done

    // what the owner has of it: the assistant in the text editor, and translation
    const me = await owner("farm", pool), file = sitesDir + "farm/site.sqlite";
    const home = await read(file, (db) => db.one`SELECT id FROM page WHERE name = 'home'`);
    assertStringIncludes((await me.go(`${me.at}?cmspid=${home}&cms_editmode=1`)).text, "cms.frontend.ai/pub/rte.js");
    assertEquals(JSON.parse((await me.call("ai.api/text", "POST", { messages: [{ role: "user", content: "Correct" }] })).text).text, "<p>Hello</p>");
    const { count } = JSON.parse((await me.call(`cms.text/page/${home}/translate`, "POST", { targetLang: "en", sourceLang: "de", ifNeeded: false })).text);
    assertEquals([count > 0, said.length, (await ai())?.calls], [true, design + 1 + count, design + 1 + count]);
    assertStringIncludes(said.at(-1)!, 'to \\"en\\"');

    for await (const _ of await pool.pack({ name: "farm" })) { /* drained */ }
    await pool.copy({ name: "farm", to: "farm-2" });
    assertEquals(await keyOf(sitesDir + "farm-2/site.sqlite"), undefined);
    globalThis.fetch = org;
    const logged = console.error;
    console.error = () => {};
    assertEquals((await pool.list()).map((s) => [s.name, s.ai]), [["farm", undefined], ["farm-2", undefined]]); // without the proxy
    console.error = logged;
  } finally {
    globalThis.fetch = org;
    await pool.close();
  }
});

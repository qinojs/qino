import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { App, requestStorage } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { Pool } from "@qino/qino/sites";
import { assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";

import api from "../nodeApi.ts";
import { list, render, renderList } from "../render.ts";

import type { Node } from "@qino/qino/cms";

const root = mkdtempSync(tmpdir() + "/sites-backend-");
const pool = new Pool({ dir: root + "/sites", url: "http://*.sites.localhost" });
const app = new App({ dir: root + "/app", db: `sqlite:${root}/app/app.sqlite` });
let socket: Awaited<ReturnType<Pool["listen"]>>, node: Node;

before(async () => {
  socket = await pool.listen(root + "/pool.sock");
  for (const name of ["one", "two"]) await pool.create({ name, title: "<b>One", email: `${name}@example.com`, lang: "en" });
  app.stores.add(import.meta.resolve("../../../module/store.json")).add("starter.cms");
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.backend.sites");
  await app.init();
  await app.settings.sites.socket(root + "/pool.sock");
  node = (await cms(app).nodeByModule("cms.backend.sites"))!;
});
after(async () => {
  socket.close();
  await pool.close();
  await app.db.close();
  rmSync(root, { recursive: true, force: true });
});

const state = async (name: string) => (await pool.list()).find((s) => s.name === name);

test("cms.backend.sites: lists what there is, escaped", async () => {
  const out = String(await list(node));
  assertStringIncludes(out, "&lt;b&gt;One");
  assertStringIncludes(out, `href="http://one.sites.localhost/"`);
  assertStringIncludes(out, "data-locked=true");
  assertStringIncludes(out, "<th colspan=5>2 ");
});

test("cms.backend.sites: locks, limits and copies; deletes and packs after a step-up", async () => {
  await api(node, { verb: "set", name: "one", locked: true });
  await api(node, { verb: "set", name: "one", mb: 10 });
  assertEquals([(await state("one"))?.locked, (await state("one"))?.mb], [true, 10]);
  assertStringIncludes(String(await list(node)), "data-locked=false");
  await api(node, { verb: "copy", name: "two", to: "three" });
  assertEquals((await state("three"))?.email, "two@example.com");
  assertEquals(await api(node, { verb: "url" }), false);

  const token = await testContext({ set: { statelessAuth: {} } }); // proves no person
  for (const verb of ["pack", "remove"]) await assertRejects(() => requestStorage.run(token, () => api(node, { verb, name: "three" })));
  const ctx = await testContext({ sess: { data: { core: { userId: () => 1, via: () => undefined, pending: () => undefined } } } }); // no factor set up
  await requestStorage.run(ctx, () => api(node, { verb: "remove", name: "three" }));
  assertEquals(await state("three"), undefined);
});

test("cms.backend.sites: only who may use the page gets a pack", async () => {
  const get = (cookie = "") => app.fetch(new Request("http://qino.test/?sites_pack=two", { headers: { cookie } }));
  assertEquals((await get()).status, 404);

  const shown = await app.fetch(new Request("http://qino.test/login"));
  const cookie = shown.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const token = cookie.match(/qinoSess=([^;]+)/)![1];
  const sess = await app.sessions.load(token);
  sess.usrId = 1; // the superuser
  sess.data.core.userId(1);
  assertEquals((await get(cookie)).status, 403); // signed in, but long ago
  sess.data.core.via({ password: Math.floor(Date.now() / 1000) });
  const res = await get(cookie);
  assertEquals([res.status, res.headers.get("content-type")], [200, "application/gzip"]);
  assertEquals([...new Uint8Array(await res.arrayBuffer()).subarray(0, 2)], [0x1f, 0x8b]);
});

test("cms.backend.sites: says when no mail account is set up", async () => {
  const ctx = await testContext({ app }), page = () => requestStorage.run(ctx, async () => String(await render(node)));
  assertStringIncludes(await page(), "No mail account");
  await app.settings["messaging.email"].address("sites@example.com");
  assertEquals((await page()).includes("No mail account"), false);
});

test("cms.backend.sites: shows and sets what the sites may spend on AI, where there is a proxy", async () => {
  assertEquals(String(await list(node)).includes("AI used"), false);
  const [site] = await pool.list();
  const out = String(await renderList(app, [{ ...site, ai: { budget: 1.5, calls: 12, unpriced: 0, cost: .254 } }]));
  for (const part of ["AI used", `title="12 `, "0.25", "name=ai min=0 step=any value=1.5"]) assertStringIncludes(out, part);
  await assertRejects(() => api(node, { verb: "set", name: site.name, ai: 2 }), Error, "no AI");
});

test("cms.backend.sites: a missing pool is a message, not an error", async () => {
  await app.settings.sites.socket("/nonexistent/pool.sock");
  assertStringIncludes(String(await list(node)), "does not answer");
});

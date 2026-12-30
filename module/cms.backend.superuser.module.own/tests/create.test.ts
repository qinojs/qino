import { test } from "node:test";
import { stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { assert, assertEquals, assertRejects, assertStringIncludes, testContext } from "@qino/qino/tests";
import { App, fs, Module, requestStorage } from "@qino/qino";

import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

/** An app with one local module to copy from, outside the app's own module folder. */
async function fixture() {
  const dir = await fs.tempDir() + "/";
  const tpl = dir + "tpl/cms.cont.demo/";
  await fs.mkdir(tpl + "pub/");
  await fs.mkdir(tpl + "tests/");
  await fs.write(`${tpl}plugin.ts`, ``);
  await fs.write(`${tpl}manifest.json`, `{ "name": "cms.cont.demo", "files": ["manifest.json", "plugin.ts", "pub/main.css"] }`);
  await fs.write(`${tpl}pub/main.css`, `[qcms-mod="cont.demo"] {\n}\n`);
  await fs.write(`${tpl}tests/demo.test.ts`, `// belongs to the template alone\n`);

  const app = new App({ dir, db: `sqlite:${dir}test.sqlite` });
  app.modules.add(new URL("../../core/plugin.ts", import.meta.url));
  app.modules.add(pathToFileURL(`${tpl}plugin.ts`).href);
  app.stores.add(new URL(pathToFileURL(dir + "module/").href)); // what the module's install() hook does
  await app.init();
  return { dir, app, node: { app } as unknown as Node };
}

/** Ask the node api, signed in by password `age` seconds ago. */
async function create(node: Node, vars: Record<string, unknown>, age = 0) {
  const password = { name: "password", label: "Password", stepUp: true, has: () => Promise.resolve(true) };
  const ctx = await testContext({
    app: { modules: { linked: () => [{ name: "auth.password", plugin: { authFactors: [password] } }] } },
    sess: { data: { core: { userId: () => 1, pending: () => undefined, via: () => ({ password: Math.floor(Date.now() / 1000) - age }) } } },
  });
  return requestStorage.run(ctx, () => cms.node.api(node, vars));
}

test("creating a module asks for a fresh proof", async () => {
  const { dir, app, node } = await fixture();
  const error = await assertRejects(() => create(node, { name: "t.late", template: "" }, 3600)) as { code?: string };
  assertEquals(error.code, "step_up_required");
  assertEquals(await stat(dir + "module/t.late").then(() => true, () => false), false);
  await app.db.close();
  await fs.remove(dir, { recursive: true });
});

test("own modules link to module administration details", async () => {
  const app = {
    dir: "/app/",
    t: (strings: TemplateStringsArray) => Promise.resolve(strings.join("")),
    stores: { get: () => ({ names: () => Promise.resolve(["cms.cont.own"]) }) },
    modules: { all: () => new Map(), linked: () => true },
  };
  const node = {
    app,
    cms: { nodeByModule: () => ({ page: () => ({ access: () => 1, url: () => Promise.resolve("/backend/superuser/module") }) }) },
  };
  const out = String(await cms.node.render(node as unknown as Node));
  assertStringIncludes(out, `href="/backend/superuser/module?mod=cms.cont.own"`);
});

test("a module is copied from a template, renamed in both forms and installed", async () => {
  const { dir, app, node } = await fixture();

  assertEquals(await create(node, { name: "cms.cont.cd.demo", template: "cms.cont.demo" }), { ok: true });
  assert(app.modules.linked("cms.cont.cd.demo"), "installed and linked right away");

  const made = dir + "module/cms.cont.cd.demo/";
  assert((await fs.text(made + "manifest.json")).includes(`"name": "cms.cont.cd.demo"`), "the manifest is renamed with the rest");
  assertEquals(await fs.text(made + "pub/main.css"), `[qcms-mod="cont.cd.demo"] {\n}\n`, "qcms-mod form replaced");
  assertEquals(await stat(made + "tests").then(() => true, () => false), false, "the template's tests stay behind");

  // Blank knows no module shape: what a module must have, and nothing a CMS would expect.
  assertEquals(await create(node, { name: "t.blank", template: "" }), { ok: true });
  assertEquals(await fs.text(dir + "module/t.blank/plugin.ts"), "export function init() {}\n");
  assertEquals(JSON.parse(await fs.text(dir + "module/t.blank/manifest.json")), {
    name: "t.blank",
    files: ["manifest.json", "plugin.ts"],
  });

  const taken = await create(node, { name: "cms.cont.cd.demo", template: "" });
  assertEquals(taken.ok, false, "the name is taken");
  const invalid = await create(node, { name: "../escape", template: "" });
  assertEquals(invalid.ok, false, "no path may be smuggled in as a name");
  assertEquals(await create(node, { name: "t.x", template: "t.unknown" }), {
    ok: false,
    message: `Template "t.unknown" is not available`,
  });
  assertEquals(await stat(dir + "module/t.x").then(() => true, () => false), false, "a failed create leaves nothing");

  const remote = new Module(
    app,
    "cms.cont.remote",
    {},
    { files: ["manifest.json", "plugin.ts", "pub/main.css", "pub/pixel.bin", "pub/name#part.txt"] },
    "https://modules.example/cms.cont.remote/plugin.ts",
  );
  app.modules.all().set(remote.name, remote);
  const assets = new Map<string, BodyInit>([
    ["manifest.json", JSON.stringify({ name: remote.name, files: remote.manifest.files })],
    ["plugin.ts", "export function init() {}\n"],
    ["pub/main.css", `[qcms-mod="cont.remote"] {\n}\n`],
    ["pub/pixel.bin", new Uint8Array([0xff, 0x00, 0xfe])],
    ["pub/name#part.txt", remote.name],
  ]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const source = new URL(url);
    if (source.hostname !== "modules.example") return originalFetch(input, init);
    const body = assets.get(decodeURIComponent(source.pathname).replace("/cms.cont.remote/", ""));
    return Promise.resolve(body === undefined ? new Response(null, { status: 404 }) : new Response(body));
  };
  try {
    assertEquals(await create(node, { name: "cms.cont.remote.copy", template: remote.name }), { ok: true });
    assets.delete("plugin.ts");
    assertEquals((await create(node, { name: "cms.cont.remote.failed", template: remote.name })).ok, false);
    assets.set("plugin.ts", `export function init() { throw new Error("broken template") }`);
    assertEquals((await create(node, { name: "cms.cont.remote.broken", template: remote.name })).ok, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const copied = dir + "module/cms.cont.remote.copy/";
  assert((await fs.text(copied + "manifest.json")).includes(`"name":"cms.cont.remote.copy"`), "remote manifest is renamed");
  assertEquals(await fs.text(copied + "pub/main.css"), `[qcms-mod="cont.remote.copy"] {\n}\n`);
  assertEquals(await fs.bytes(copied + "pub/pixel.bin"), new Uint8Array([0xff, 0x00, 0xfe]));
  assertEquals(await fs.text(copied + "pub/name#part.txt"), "cms.cont.remote.copy");
  assertEquals(await stat(dir + "module/cms.cont.remote.failed").then(() => true, () => false), false, "a failed download leaves nothing");
  assertEquals(app.modules.get("cms.cont.remote.broken"), undefined, "a module that cannot link is forgotten");

  await app.db.close();
  await fs.remove(dir, { recursive: true });
});

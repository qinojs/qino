import { test } from "node:test";
import { stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { fs } from "../lib/fs.ts";
import { assertEquals, assertStringIncludes } from "./deps.ts";
import { itemRoot, u2Root } from "../lib/util.ts";

const moduleDir = fileURLToPath(new URL("../../", import.meta.url));
const metaDir = fileURLToPath(new URL("../../../meta/", import.meta.url));
const testModuleDir = fileURLToPath(new URL("../../../test-modules/", import.meta.url));
const shopDir = fileURLToPath(new URL("../../../shop/", import.meta.url));
const finDir = fileURLToPath(new URL("../../../fin/", import.meta.url));
const iotDir = fileURLToPath(new URL("../../../iot/", import.meta.url));
const opsDir = fileURLToPath(new URL("../../../ops/", import.meta.url));
const extrasDir = fileURLToPath(new URL("../../../extras/", import.meta.url));
const qinoDir = fileURLToPath(new URL("../../../", import.meta.url));
const stores = [moduleDir, shopDir, finDir, iotDir, opsDir, extrasDir, testModuleDir];
const sourceDirs = [moduleDir, metaDir, shopDir, finDir, iotDir, opsDir, extrasDir, testModuleDir];

async function* files(dir: string): AsyncGenerator<string> {
  for (const entry of await fs.list(dir)) {
    const path = dir + entry.name;
    if (entry.isDirectory) {
      yield* files(path + "/");
    } else if (entry.isFile && entry.name.endsWith(".ts")) {
      yield path;
    }
  }
}

// The clause must not contain a quote, or the optional group hunts for a `from` across statements
// and swallows side-effect-only imports (`import "./x.ts";`) whole. matchAll clones the regex, so
// both readers below can share this one.
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?<type>type\s+)?(?<clause>[^;'"]*?\s+from\s+)?["'](?<spec>[^"']+)["']/g;

/** Qino specifiers a file imports, each with the names taken from it ("*" = namespace or star). */
function imports(source: string) {
  const found = new Map<string, Set<string>>();
  for (const { groups } of source.matchAll(IMPORT)) {
    if (!groups!.spec.startsWith(".") && !groups!.spec.startsWith("@qino/qino")) continue;
    const names = found.getOrInsertComputed(groups!.spec, () => new Set<string>());
    const clause = (groups!.clause ?? "").replace(/\s+from\s+$/, "").replace(/^type\s+/, "").trim();
    if (clause.startsWith("*")) { names.add("*"); continue; }
    const braces = clause.match(/\{([\s\S]*?)\}/);
    if (clause.slice(0, braces?.index ?? clause.length).replace(/,$/, "").trim()) names.add("default");
    for (const part of braces?.[1].split(",") ?? []) {
      const name = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0];
      if (name) names.add(name);
    }
  }
  return found;
}

/** Qino specifiers a file imports *values* from. `import type` and inline `type` names need no
 *  linked module, which is what keeps the duck-typed extension points free of dependencies. */
function valueImports(source: string) {
  const found = new Set<string>();
  for (const { groups } of source.matchAll(IMPORT)) {
    const { type, spec } = groups!;
    if ((!spec.startsWith(".") && !spec.startsWith("@qino/qino")) || type) continue;
    const clause = (groups!.clause ?? "").replace(/\s+from\s+$/, "").trim();
    const braces = clause.match(/\{([\s\S]*?)\}/);
    // No clause is a side-effect import, and anything before the braces is a default or namespace —
    // both run the module. Otherwise it takes a value only if some name is not `type`-prefixed.
    if (!clause || clause.slice(0, braces?.index ?? clause.length).replace(/,$/, "").trim()) found.add(spec);
    else if (braces?.[1].split(",").some((name) => name.trim() && !/^type\s/.test(name.trim()))) found.add(spec);
  }
  return found;
}

/** Local target of a relative or @qino/qino package import. */
function targetPath(spec: string, file: string) {
  const url = spec.startsWith(".") ? new URL(spec, pathToFileURL(file)).href : import.meta.resolve(spec);
  return url.startsWith("file:") ? fileURLToPath(url) : undefined;
}

/** Names a module exposes, or undefined when `export * from` makes them unenumerable. */
function exports(source: string) {
  if (/^export\s+\*\s+from/m.test(source)) return;
  const names = new Set<string>();
  for (const m of source.matchAll(/^export\s+(?:declare\s+)?(?:abstract\s+)?(?:const|let|var|function|async\s+function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of source.matchAll(/^export\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from/gm)) names.add(m[1]);
  for (const m of source.matchAll(/^export\s+(?:type\s+)?\{([\s\S]*?)\}/gm)) {
    for (const part of m[1].split(",")) {
      const bits = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (bits[0]) names.add(bits.at(-1)!);
    }
  }
  if (/^export\s+default\b/m.test(source)) names.add("default");
  return names;
}

/** Every mod.ts, as module name -> absolute path. */
async function barrels() {
  const found = new Map<string, string>();
  for (const entry of await fs.list(moduleDir)) {
    const path = `${moduleDir}${entry.name}/mod.ts`;
    if (entry.isDirectory && await stat(path).then(() => true, () => false)) found.set(entry.name, path);
  }
  return found;
}

// A module has two doors outward: mod.ts, and tests/deps.ts for what other modules' tests need.
// plugin.ts is the loader's. Everything else is internal — which frees lib/, view/, parts/ and bots/
// to describe a role rather than a privacy level.
const DOORS = /^(?:mod\.ts|tests\/deps\.ts)$/;

// Still open, because the consumer is the defect and fixing it is a design change: `api` is a
// manifest field the loader already publishes as app.apiTree["cms"]. See qinojs/doc/PLAN-modules.md.
const OPEN = new Set<string>();

/** The module folders below a store directory, as `<store dir><module>/`. */
async function* moduleDirs(dir: string): AsyncGenerator<string> {
  for (const entry of await fs.list(dir)) {
    if (entry.isDirectory && await stat(`${dir}${entry.name}/manifest.json`).then(() => true, () => false)) {
      yield `${dir}${entry.name}/`;
    }
  }
}

/** Every file a module consists of, relative to its folder. `tests/` stays behind: a consumer runs
 *  the module, not its suite — the same cut the module copier makes. */
async function modulePaths(dir: string, base = dir) {
  const found: string[] = [];
  for (const entry of await fs.list(dir)) {
    if (entry.isDirectory) {
      if (dir === base && entry.name === "tests") continue;
      found.push(...await modulePaths(`${dir}${entry.name}/`, base));
    } else if (entry.isFile) found.push((dir + entry.name).slice(base.length));
  }
  return found.sort();
}

test("every module manifest has a description", async () => {
  const missing = [];
  for (const store of stores) {
    for await (const dir of moduleDirs(store)) {
      const manifest = JSON.parse(await fs.text(dir + "manifest.json"));
      if (!manifest.description?.trim()) missing.push(dir.slice(store.length));
    }
  }
  assertEquals(missing, []);
});

// A remote consumer cannot list a directory, so a published module has to enumerate itself. Nothing
// keeps that list correct but this test: add an asset, forget the manifest, and it says so — with
// the array to paste. Modules that are not published carry no `files` and are not checked.
test("a manifest that lists its files lists all of them", async () => {
  for (const store of stores) {
    for await (const dir of moduleDirs(store)) {
      const manifest = JSON.parse(await fs.text(dir + "manifest.json"));
      if (!manifest.files) continue;
      assertEquals(manifest.files.toSorted(), await modulePaths(dir), `files of ${dir.slice(store.length)}`);
    }
  }
});

test("module icons expose the fragment rendered by moduleIcon", async () => {
  for (const store of stores) {
    for await (const dir of moduleDirs(store)) {
      const manifest = JSON.parse(await fs.text(dir + "manifest.json"));
      if (!manifest.files?.includes("pub/module.svg")) continue;
      assertStringIncludes(await fs.text(dir + "pub/module.svg"), 'id="main"', dir.slice(store.length));
    }
  }
});

async function assertStore(dir: string) {
  const store = JSON.parse(await fs.text(dir + "store.json"));
  const plugins = [];
  for (const entry of await fs.list(dir)) {
    const hasPlugin = entry.isDirectory && await stat(`${dir}${entry.name}/plugin.ts`).then((stat) => stat.isFile(), () => false);
    if (hasPlugin) plugins.push(entry.name);
  }
  assertEquals(Object.keys(store.modules).sort(), plugins.sort());
}

test("module stores list every plugin directory", async () => {
  await assertStore(moduleDir);
  await assertStore(finDir);
  await assertStore(iotDir);
  await assertStore(extrasDir);
  await assertStore(testModuleDir);
});

// item.js is pinned twice: `@qino/item/` (jsr) serves deno, `@qino/item-cdn/` serves the browser,
// because no browser can load a `jsr:` url. Bump one and the other keeps serving the old files.
test("the two item.js pins name the same version", async () => {
  const config = JSON.parse(await fs.text(qinoDir + "deno.json"));
  const version = (s: string) => s.match(/@[\^~v]?([\d.]+)\//)?.[1];
  assertEquals(version(config.imports["@qino/item-cdn/"]), version(config.imports["@qino/item/"]));
  assertEquals(itemRoot, config.imports["@qino/item-cdn/"]);
});

test("browser u2Root matches the import map", async () => {
  const config = JSON.parse(await fs.text(qinoDir + "deno.json"));
  assertEquals(u2Root, config.imports["@qino/u2/"]);
});

// A browser must be able to load them as modules: right MIME type, and CORS for a cross-origin
// import. That is exactly what jsr.io does not do, and why these are jsDelivr URLs.
test("the browser CDN roots are loadable cross-origin", { skip: !(() => { try { return process.env.NET_TESTS; } catch { return false; } })() }, async () => {
  for (const url of [itemRoot + "item.js", u2Root + "js/dialog/dialog.js"]) {
    const res = await fetch(url);
    assertEquals(res.ok, true, url);
    assertEquals(res.headers.get("access-control-allow-origin"), "*", url);
    const mime = res.headers.get("content-type")?.split(";")[0];
    assertEquals(mime === "text/javascript" || mime === "application/javascript", true, `${url} → ${mime}`);
    await res.body?.cancel();
  }
});

test("test-store plugins are importable", async () => {
  const store = JSON.parse(await fs.text(testModuleDir + "store.json"));
  for (const name of Object.keys(store.modules)) await import(pathToFileURL(`${testModuleDir}${name}/plugin.ts`).href);
});

test("modules only consume public APIs of other modules", async () => {
  const errors = [];
  const roots: string[] = [];
  for (const store of sourceDirs) for await (const root of moduleDirs(store)) roots.push(root);
  const owner = (path: string) => roots.find((root) => path.startsWith(root));
  for (const sourceDir of sourceDirs) {
    for await (const file of files(sourceDir)) {
      const sourceRoot = owner(file);
      for (const spec of imports(await fs.text(file)).keys()) {
        const target = targetPath(spec, file);
        if (!target) continue;
        const targetRoot = owner(target);
        if (!targetRoot || targetRoot === sourceRoot) continue;
        const fileRel = file.slice(qinoDir.length), targetRel = target.slice(qinoDir.length);
        if (file.startsWith(moduleDir) && target.startsWith(moduleDir) &&
          OPEN.has(`${file.slice(moduleDir.length)} -> ${target.slice(moduleDir.length)}`)) continue;
        const door = target.slice(targetRoot.length);
        if (spec.startsWith(".")) errors.push(`${fileRel} imports ${targetRel} relatively — use its package export`);
        else if (!DOORS.test(door)) errors.push(`${fileRel} imports ${targetRel} — not a door (mod.ts, tests/deps.ts)`);
        else if (door.startsWith("tests/") && !fileRel.includes("/tests/")) errors.push(`${fileRel} imports test-only ${targetRel}`);
      }
    }
  }
  assertEquals(errors, []);
});

// Optional integrations: a value import of a module that need not be linked, so the installation
// without it crashes on first use. Declaring the dependency is the wrong repair — it would drag the
// whole module in for a link, a widget or a prompt. They want an extension point, and until that
// vocabulary exists (see qinojs/doc/PLAN-modules.md) they stay named here rather than invisible.
const OPTIONAL = new Set([
  "cms.backend.iot/nodeApi.ts -> iot.record", // manual measurements, guarded by modules.linked("iot.record")
  "cms.backend.superuser.requests/mod.ts -> security", // suspicion badge, guarded by modules.linked("security")
  "cms.backend.superuser.requests/mod.ts -> locale.geoip", // country badge, guarded by modules.linked("locale.geoip")
  "cms.backend.superuser.error_report/plugin.ts -> cms.backend.superuser.requests", // ipBadges: stateless, guards its own optional modules
  "cms.backend.superuser.security.suspects/plugin.ts -> locale.geoip", // country badge, guarded by modules.linked("locale.geoip")
  "cms.backend.superuser.db.query/lib/ai.ts -> ai.tools", // "explain this query" is a bonus, not the console
  "cms.text/api.ts -> ai", // translation, guarded by modules.linked("ai")
  "cms.backend.superuser.error_report/plugin.ts -> fileEditor", // editorUrl: "open the file that threw"
  "cms.backend.superuser.module/detail.ts -> fileEditor",
  "cms.cont.html/plugin.ts -> fileEditor",
  "cms.cont.ts/plugin.ts -> fileEditor",
  "cms.frontend/plugin.ts -> fileEditor", // editorUrl: "open this file", if an editor is configured
  "cms.layout.deck.1/plugin.ts -> fileEditor",
  "cms.layout.standard.1/plugin.ts -> fileEditor",
  "cms/api-exports.ts -> user.image", // the users' images in a search, guarded by modules.linked("user.image")
  "cms.layout.backend/plugin.ts -> user.image", // the user's image in the toolbar, guarded by modules.linked("user.image")
]);

/** What a module may import values from. `dependencies` is transitive — declaring one module brings
 *  its own declarations along — and `core` is there for everyone, since `App` declares it itself. */
function linked(manifests: Map<string, string[]>, mod: string) {
  const seen = new Set(["core", mod]);
  const walk = (name: string) => {
    for (const dep of manifests.get(name) ?? []) if (!seen.has(dep)) { seen.add(dep); walk(dep); }
  };
  walk(mod);
  return seen;
}

// A type import only has to compile, a value import has to *be there* at runtime. So this is the
// rule that keeps a module from crashing in an installation that never asked for its neighbour.
test("modules only take values from modules they depend on", async () => {
  const manifests = new Map<string, string[]>();
  for await (const dir of moduleDirs(moduleDir)) {
    const manifest = JSON.parse(await fs.text(dir + "manifest.json"));
    manifests.set(dir.slice(moduleDir.length, -1), manifest.dependencies ?? []);
  }

  const errors = [];
  for await (const file of files(moduleDir)) {
    const fileRel = file.slice(moduleDir.length);
    if (fileRel.includes("/tests/")) continue; // a suite runs against the whole app, not one module
    const mod = fileRel.split("/")[0];
    if (!manifests.has(mod)) continue;
    const allowed = linked(manifests, mod);
    for (const spec of valueImports(await fs.text(file))) {
      const target = targetPath(spec, file);
      if (!target?.startsWith(moduleDir)) continue;
      const targetModule = target.slice(moduleDir.length).split("/")[0];
      if (allowed.has(targetModule) || OPTIONAL.has(`${fileRel} -> ${targetModule}`)) continue;
      errors.push(`${fileRel} takes values from "${targetModule}", which ${mod} does not depend on`);
    }
  }
  assertEquals(errors, []);
});

// Prospective package boundary: cms* ships as @qino/cms, the rest as @qino/qino. An edge from the
// lower to the upper layer would make the cms unextractable — type-only imports included, they are
// just as unresolvable across a package split. Starters build site content, so they ship with the cms.
const isCms = (mod: string) => mod === "cms" || mod.startsWith("cms.") || mod.startsWith("starter.");

test("the qino layer never imports from the cms layer", async () => {
  const errors = [];
  for await (const file of files(moduleDir)) {
    const fileRel = file.slice(moduleDir.length);
    if (isCms(fileRel.split("/")[0])) continue;
    for (const spec of imports(await fs.text(file)).keys()) {
      const target = targetPath(spec, file);
      if (!target?.startsWith(moduleDir)) continue;
      const targetRel = target.slice(moduleDir.length);
      if (isCms(targetRel.split("/")[0])) errors.push(`${fileRel} imports ${targetRel}`);
    }
  }
  assertEquals(errors, []);
});

// While every consumer lives in this tree, "nobody imports it" is a reliable signal and deleting is
// free. The day an outside consumer exists the premise is gone, and the rule becomes "used, or listed".
const EXTERNAL = new Set([
  "core/mod.ts Route", // test-modules/cms.cont.apitest consumes this public type
  "cms.cont.ts/mod.ts NodeRender", // types the node files cms.cont.ts generates, outside this tree
  "cms.backend.ai/mod.ts CATALOG", // site modules outside this tree set up the known providers they have keys for
]);

test("no mod.ts exports anything nobody imports", async () => {
  const used = new Map<string, Set<string>>();
  for (const sourceDir of sourceDirs) {
    for await (const file of files(sourceDir)) {
      for (const [spec, names] of imports(await fs.text(file))) {
        const target = targetPath(spec, file);
        if (!target?.startsWith(moduleDir)) continue;
        const set = used.getOrInsertComputed(target, () => new Set<string>());
        for (const name of names) set.add(name);
      }
    }
  }
  const errors = [];
  for (const [name, path] of await barrels()) {
    const names = exports(await fs.text(path));
    const hits = used.get(path);
    if (!names || hits?.has("*")) continue;
    for (const n of [...names].sort()) {
      if (hits?.has(n) || EXTERNAL.has(`${name}/mod.ts ${n}`)) continue;
      errors.push(`${name}/mod.ts exports unused ${n} — drop it, or add it to EXTERNAL with a reason`);
    }
  }
  assertEquals(errors, []);
});

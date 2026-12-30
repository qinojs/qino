// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { fs, requestStorage } from "@qino/qino";
import { assertEquals, assertRejects, assertStringIncludes, fakeT, testContext } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

function fixture(query = {}) {
  const demo = {
    name: "demo.module",
    source: "https://modules.example/demo.module/plugin.ts",
    modUrl: "https://modules.example/demo.module/",
    description: "Demo description",
    dependencies: ["core"],
    manifest: { description: "Demo description", dependencies: ["core"] },
    plugin: { init() {}, api: { things: { get() {} } } },
  };
  const modules = new Map([["demo.module", demo]]);
  const app = {
    t: fakeT,
    modules: {
      all: () => modules,
      get: (name: string) => modules.get(name),
      linked: () => true,
      declared: () => false,
      failures: () => new Map(),
    },
    stores: { all: () => [] },
    db: { col: () => Promise.resolve([]) },
  };
  const ctx = {
    req: { query, url: { toURL: () => new URL("http://test/backend/superuser/module") } },
    user: { superuser: true },
    state: {},
  };
  return { node: { app, vs: { module: "cms.backend.superuser.module" } }, ctx };
}

test("module administration combines stores and module metadata", async () => {
  const { node, ctx } = fixture();
  const out = await requestStorage.run(ctx as any, () => cms.node.render(node as any, { ctx: ctx as any }).then(String));
  assertStringIncludes(out, "Module stores");
  assertStringIncludes(out, "demo.module");
  assertStringIncludes(out, "Demo description");
  assertStringIncludes(out, "dependencies");
  if (out.includes("Exports")) throw new Error("Exports belong on the detail page only");
});

test("module administration keeps the module detail view", async () => {
  const { node, ctx } = fixture({ mod: "demo.module" });
  const out = await requestStorage.run(ctx as any, () => cms.node.render(node as any, { ctx: ctx as any }).then(String));
  assertStringIncludes(out, "Demo description");
  assertStringIncludes(out, "Exports");
  assertStringIncludes(out, "API routes");
  assertStringIncludes(out, "Remote module");
});

test("creating a file in a module needs a fresh proof and stays inside the module", async () => {
  const dir = await fs.tempDir() + "/";
  try {
    const node = { app: { modules: { get: () => ({ dir }) } } } as any;
    const run = async (file: string, set = {}) => {
      const ctx = await testContext({
        sess: { data: { core: { userId: () => 1, pending: () => undefined, via: () => ({}) } } },
        set: { user: { superuser: true }, ...set },
      });
      return requestStorage.run(ctx, () => cms.node.api(node, { act: "createFile", mod: "demo.module", file }));
    };
    const error = await assertRejects(() => run("lib/a.ts", { statelessAuth: true })) as { code?: string };
    assertEquals([error.code, !!await fs.stat(dir + "lib/a.ts", { ttl: 0 })], ["step_up_required", false]);
    assertEquals(await run("lib/a.ts"), { ok: true });
    assertEquals(await fs.text(dir + "lib/a.ts"), "");
    assertEquals([(await run("../a.ts")).ok, (await run("lib/a.ts")).ok], [false, false]);
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

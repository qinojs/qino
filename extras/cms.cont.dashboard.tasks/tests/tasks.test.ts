import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms, pick } from "../plugin.ts";

import type { Task } from "@qino/qino/task";

const task = (o: Partial<Task>): Task => ({
  id: 1, parent_id: 0, usr_id: 2, title: "", description: "", due: "", repeat: "", priority: 0, estimate: 0,
  done: 0, created: 0, created_by: 2, changed: 0, changed_by: 2, deleted: 0, ...o,
});
const TASKS = [
  task({ id: 1, title: "Project" }),
  task({ id: 2, parent_id: 1, title: "<b>later</b>" }),
  task({ id: 3, parent_id: 1, title: "overdue", due: "2020-01-02", priority: 100 }),
  task({ id: 4, title: "someone else's", usr_id: 6 }),
];

const SITE = "https://tasks.example.com/";
const setup = (settings: Record<string, unknown>, superuser = true, key = "qk_secret") => {
  const ctx = { lang: "en", userId: 1, user: superuser ? { superuser: 1 } : null, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = {
    settings: { core: { keys: { "tasks.example.com": Promise.resolve(key) } } },
    t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") },
  };
  const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => settings[key] }) };
  return { node, render: async () => String(await cms.node.render(node as never, { ctx } as never)) };
};
/** Answer as the other site would; resolves with what it was asked. */
async function asked(answer: () => Response, fn: () => Promise<unknown>) {
  const real = globalThis.fetch, calls: [string, RequestInit | undefined][] = [];
  globalThis.fetch = ((url: URL, init?: RequestInit) => (calls.push([String(url), init]), Promise.resolve(answer()))) as typeof fetch;
  try { await fn(); } finally { globalThis.fetch = real; }
  return calls;
}

test("pick: only what has nothing open below it, the most urgent first, of one user if asked", () => {
  assertEquals(pick(TASKS).map((t) => t.id)[0], 3);
  assertEquals(pick(TASKS).length, 3);
  assertEquals(pick(TASKS, 2).map((t) => t.id), [3, 2]);
});

test("a visitor sees no tasks, and the other site is not asked", async () => {
  const calls = await asked(() => Response.json(TASKS), async () => assertStringIncludes(await setup({ site: SITE }, false).render(), "Only for administrators."));
  assertEquals(calls.length, 0);
});

test("without a key the tile says what is missing", async () => {
  assertStringIncludes(await setup({ site: SITE }, true, "").render(), "core.keys");
});

test("it lists the tasks escaped, asks the other site once, and never shows the key", async () => {
  const { render } = setup({ site: SITE, usr: 2, count: 1 });
  const { render: all } = setup({ site: SITE });
  const calls = await asked(() => Response.json(TASKS), async () => {
    const out = await render();
    assertStringIncludes(out, "overdue");
    assertStringIncludes(out, "and 1 more");
    assertStringIncludes(await all(), "&lt;b&gt;later&lt;/b&gt;");
    assertEquals((await render()).includes("qk_secret"), false);
  });
  assertEquals(calls.length, 2); // one per app
  assertEquals(calls[0][0], "https://tasks.example.com/api/task/tasks");
});

test("the other site down: the tile says so, and tries again", async () => {
  const { render } = setup({ site: SITE });
  const calls = await asked(() => new Response("", { status: 502 }), async () => {
    assertStringIncludes(await render(), "cannot be reached");
    await render();
  });
  assertEquals(calls.length, 2);
});

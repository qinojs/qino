import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms, pick } from "../plugin.ts";

import type { Task } from "@qino/qino/task";

const task = (o: Partial<Task>): Task => ({
  id: 1, parent_id: 0, usr_id: 2, title: "", description: "", ask: "", answer: "", start: "", due: "", repeat: "", priority: 0, estimate: 0,
  done: 0, created: 0, created_by: 2, changed: 0, changed_by: 2, deleted: 0, ...o,
});
const TASKS = [
  task({ id: 1, title: "Project" }),
  task({ id: 2, parent_id: 1, title: "<b>later</b>" }),
  task({ id: 3, parent_id: 1, title: "overdue", due: "2020-01-02", priority: 100 }),
  task({ id: 4, title: "someone else's", usr_id: 6 }),
];

/** As the other site lists them. */
const LIST = { total: TASKS.length, tasks: TASKS };

const LINK = "https://tasks.example.com/sub/task/link?token=tl_secret", OTHER = "https://other.example.com/task/link?token=tl_other";
const setup = (settings: Record<string, unknown>, superuser = true) => {
  const ctx = { lang: "en", userId: 1, user: superuser ? { superuser: 1 } : null, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = {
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

test("pick: only what has nothing open below it, with what it is part of, of one user if asked", () => {
  const all = pick(TASKS);
  assertEquals(all.map((p) => p.task.id), [2, 3, 4]);
  assertEquals(all[0].above?.title, "Project");
  assertEquals(pick(TASKS, 2).map((p) => p.task.id), [2, 3]);
});

test("a visitor sees no tasks, and no other site is asked", async () => {
  const calls = await asked(() => Response.json(LIST), async () => assertStringIncludes(await setup({ links: LINK }, false).render(), "Only for administrators."));
  assertEquals(calls.length, 0);
});

test("without a link to a task the tile says what is missing", async () => {
  for (const links of ["", "nonsense", "https://example.com/", "javascript:alert(1)//task/link?token=x"]) {
    assertStringIncludes(await setup({ links }).render(), "Add links to tasks");
  }
});

test("the tasks behind all links, the most urgent first, escaped; each link is asked once and never shown", async () => {
  const { render } = setup({ links: `${LINK}\n${OTHER}`, usr: 2, count: 3 });
  const calls = await asked(() => Response.json(LIST), async () => {
    const out = await render();
    assertEquals([...out.matchAll(/value=(\d+) data-from=(\d+)/g)].map((m) => m.slice(1).join("@")), ["3@0", "3@1", "2@0"]);
    assertStringIncludes(out, "&lt;b&gt;later&lt;/b&gt;");
    assertStringIncludes(out, "and 1 more");
    assertEquals((await render()).includes("tl_"), false);
  });
  assertEquals(calls.map(([url]) => url), ["https://tasks.example.com/sub/api/task/tasks?max=200&offset=0", "https://other.example.com/api/task/tasks?max=200&offset=0"]);
  assertEquals((calls[0][1]?.headers as Record<string, string>).authorization, "Bearer tl_secret");
});

test("a link that leads nowhere: the others still show, and it is tried again", async () => {
  const { render } = setup({ links: `${LINK} ${OTHER}` });
  let n = 0;
  const calls = await asked(() => n++ ? Response.json(LIST) : new Response("", { status: 401 }), async () => {
    const out = await render();
    assertStringIncludes(out, "Not all tasks can be reached.");
    assertStringIncludes(out, "overdue");
    assertEquals((await render()).includes("Not all"), false);
  });
  assertEquals(calls.length, 3);
});

import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const day = (days: number) => Temporal.Now.plainDateISO().add({ days }).toString();

const render = async (userId: number, rows: Record<string, unknown>[] = [], settings: Record<string, unknown> = {}) => {
  const ctx = { lang: "en", userId, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = { db: { query: () => Promise.resolve(rows.map((row) => ({ parent_id: 0, priority: 0, estimate: 0, created: 0, ...row }))) }, t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
  const nodeCms = { url: (v: string, ret: { target?: string }) => Promise.resolve(v === "9" ? (ret.target = "_self", "/tasks") : undefined) };
  const node = { app, cms: nodeCms, settings: new Proxy({}, { get: (_, k) => () => settings[k as string] }) };
  return String(await cms.node.render(node as never, { ctx } as never));
};

test("a visitor is asked to sign in", async () => {
  assertStringIncludes(await render(0), "Sign in to see your tasks.");
});

test("one's own tasks, below others too, not those with open ones below; the overdue marked, titles escaped", async () => {
  const out = await render(7, [
    { id: 1, usr_id: 7, title: "<b>late</b>", due: "2020-01-01" },
    { id: 2, usr_id: 7, parent_id: 1, title: "later", due: day(30) },
    { id: 3, usr_id: 7, title: "someday", due: "" },
    { id: 4, usr_id: 8, title: "theirs", due: day(1) },
    { id: 5, usr_id: 7, title: "gone", due: "2020-01-01" },
  ]);
  assertStringIncludes(out, `<li data-id=5 class=-late>`);
  assertStringIncludes(out, "<span><small class=-parent>&lt;b&gt;late&lt;/b&gt;</small> later</span>");
  assertEquals(out.includes(`<li data-id=1`), false);
  assertStringIncludes(out, `<li data-id=2>`);
  assertStringIncludes(out, `<li data-id=3>`);
  assertEquals(out.includes("theirs"), false);
  assertEquals(/data-id=3>[^]*?<\/li>/.exec(out)![0].includes("<time"), false);
  assertStringIncludes(await render(7, [{ id: 4, usr_id: 8, title: "theirs", due: "" }]), "Nothing to do.");
  // Date.parse skips what is in parentheses, so a due may hold any text there
  const due = "2020-01-01 ( onclick=x )";
  assertStringIncludes(await render(7, [{ id: 1, usr_id: 7, title: "a", due }]), `datetime="${due}"`);
});

test("the most urgent first: new, high priority, due", async () => {
  const out = await render(7, [
    { id: 1, usr_id: 7, title: "old", due: "", created: 0 },
    { id: 2, usr_id: 7, title: "high", due: "", created: 0, priority: 100 },
    { id: 3, usr_id: 7, title: "new", due: "", created: Math.floor(Date.now() / 1000), estimate: 90 },
    { id: 4, usr_id: 7, title: "today", due: day(0), created: 0 },
  ]);
  assertStringIncludes(out, `<abbr class=-priority title="Priority: High">!!!</abbr> high`);
  assertStringIncludes(out, `<time class=-estimate datetime=PT90M>1 hr, 30 min</time>`);
  assertStringIncludes(out, `<span><small class=u2-badge>new</small> new</span>`);
  assertEquals(out.split("u2-badge").length - 1, 1);
  assertEquals(["new", "today", "high", "old"].map((t) => out.indexOf(`${t}</span>`)).every((at, i, all) => at > (all[i - 1] ?? -1)), true);
});

test("at most max tasks", async () => {
  const rows = [1, 2, 3].map((id) => ({ id, usr_id: 7, title: `t${id}`, due: day(id) }));
  const out = await render(7, rows, { max: 2 });
  assertStringIncludes(out, "t2");
  assertEquals(out.includes("t3"), false);
  const many = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, usr_id: 7, title: `t${i + 1}`, due: "" }));
  assertEquals((await render(7, many)).split("<li").length - 1, 20);
});

test("a text with a description opens it, loaded then; only the box ticks off", async () => {
  const out = await render(7, [{ id: 1, usr_id: 7, title: "a", due: "", description: "<p>x <script>1</script></p>" }, { id: 2, usr_id: 7, title: "b", due: "", description: "" }]);
  assertEquals(out.split("<details><summary>").length - 1, 1);
  assertEquals(out.includes("<label"), false);
  assertStringIncludes(out, `<input type=checkbox aria-label="b">`);
  assertEquals(out.includes("<script>"), false);
});

test("a question opens to be answered, without a description too", async () => {
  const out = await render(7, [{ id: 1, usr_id: 7, title: "Now?", due: "", description: "", ask: "{}" }]);
  assertStringIncludes(out, `<input type=checkbox aria-label="Now?" data-ask="{}">`);
  assertStringIncludes(out, "<details><summary>Now?</summary></details>");
});

test("the heading links where the url setting points", async () => {
  assertStringIncludes(await render(7, [], { url: "9" }), `<h2><a href="/tasks">Tasks</a></h2>`);
  assertStringIncludes(await render(7), `<h2>Tasks</h2>`);
});

test("a task just done shows so for a moment, and no longer keeps the one above it out", async () => {
  const out = await render(7, [{ id: 1, usr_id: 7, title: "top", due: "" }, { id: 2, usr_id: 7, parent_id: 1, title: "step", due: "", done: 5 }]);
  assertStringIncludes(out, `<li data-id=2 class=-leaving>`);
  assertStringIncludes(out, `<input type=checkbox aria-label="step" checked>`);
  assertStringIncludes(out, "<s>step</s>");
  assertStringIncludes(out, `<li data-id=1>`);
});

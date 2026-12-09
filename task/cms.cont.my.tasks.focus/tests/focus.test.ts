import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const day = (days: number) => Temporal.Now.plainDateISO().add({ days }).toString();

const render = async (userId: number, rows: Record<string, unknown>[] = [], settings: Record<string, unknown> = {}) => {
  const ctx = { lang: "en", userId, res: { headers: new Headers() } };
  const app = { db: { query: () => Promise.resolve(rows) }, t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
  const nodeCms = { url: (v: string, ret: { target?: string }) => Promise.resolve(v === "9" ? (ret.target = "_self", "/tasks") : undefined) };
  const node = { app, cms: nodeCms, settings: new Proxy({}, { get: (_, k) => () => settings[k as string] }) };
  return String(await cms.node.render(node as never, { ctx } as never));
};

test("a visitor is asked to sign in", async () => {
  assertStringIncludes(await render(0), "Sign in to see your tasks.");
});

test("one's own tasks, below others too; the overdue marked, titles escaped", async () => {
  const out = await render(7, [
    { id: 1, usr_id: 7, title: "<b>late</b>", due: "2020-01-01" },
    { id: 2, usr_id: 7, parent_id: 1, title: "later", due: day(30) },
    { id: 3, usr_id: 7, title: "someday", due: "" },
    { id: 4, usr_id: 8, title: "theirs", due: day(1) },
  ]);
  assertStringIncludes(out, `<li data-id=1 class=-late>`);
  assertStringIncludes(out, "&lt;b&gt;late&lt;/b&gt;");
  assertStringIncludes(out, `<li data-id=2>`);
  assertStringIncludes(out, `<li data-id=3>`);
  assertEquals(out.includes("theirs"), false);
  assertEquals(out.includes("<time", out.indexOf("someday")), false);
  assertStringIncludes(await render(7, [{ id: 4, usr_id: 8, title: "theirs", due: "" }]), "Nothing to do.");
});

test("at most max tasks", async () => {
  const rows = [1, 2, 3].map((id) => ({ id, usr_id: 7, title: `t${id}`, due: day(id) }));
  const out = await render(7, rows, { max: 2 });
  assertStringIncludes(out, "t2");
  assertEquals(out.includes("t3"), false);
  const many = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, usr_id: 7, title: `t${i + 1}`, due: "" }));
  assertEquals((await render(7, many)).split("<li").length - 1, 20);
});

test("the heading links where the url setting points", async () => {
  assertStringIncludes(await render(7, [], { url: "9" }), `<h2><a href=/tasks>Tasks</a></h2>`);
  assertStringIncludes(await render(7), `<h2>Tasks</h2>`);
});

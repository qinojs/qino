import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const render = async (userId: number, rows: Record<string, unknown>[] = [], settings: Record<string, unknown> = {}) => {
  const ctx = { lang: "en", userId, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = { db: { query: () => Promise.resolve(rows) }, t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
  const nodeCms = { url: (v: string, ret: { target?: string }) => Promise.resolve(v === "9" ? (ret.target = "_self", "/tasks") : undefined) };
  const node = { app, cms: nodeCms, settings: new Proxy({}, { get: (_, k) => () => settings[k as string] }) };
  return String(await cms.node.render(node as never, { ctx } as never));
};

test("a visitor is asked to sign in", async () => {
  assertStringIncludes(await render(0), "Sign in to see your tasks.");
});

test("open tasks with their due date; the overdue marked, titles escaped", async () => {
  const out = await render(7, [
    { id: 1, title: "<b>late</b>", due: "2020-01-01" },
    { id: 2, title: "someday", due: "" },
  ]);
  assertStringIncludes(out, `data-id=1 class=-late`);
  assertStringIncludes(out, "&lt;b&gt;late&lt;/b&gt;");
  assertEquals(out.includes("<time", out.indexOf("someday")), false);
});

test("the heading links where the url setting points", async () => {
  assertStringIncludes(await render(7, [], { url: "9" }), `<header class=-head><a href=/tasks>Tasks</a></header>`);
  assertStringIncludes(await render(7), `<header class=-head>Tasks</header>`);
});

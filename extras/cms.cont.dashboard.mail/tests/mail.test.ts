import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const render = async (settings: Record<string, unknown>, superuser = true) => {
  const ctx = { lang: "en", user: superuser ? { superuser: 1 } : null, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = { t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
  const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => settings[key] }) };
  return String(await cms.node.render(node as never, { ctx } as never));
};

test("a visitor sees no mailbox", async () => {
  assertStringIncludes(await render({ host: "imap.example.com", user: "a@example.com", pass: "x" }, false), "Only for administrators.");
});

test("without an account the tile says what is missing, and never shows the password", async () => {
  const out = await render({ user: "a@example.com", pass: "secret" });
  assertStringIncludes(out, "Add host, user and password");
  assertEquals(out.includes("secret"), false);
});

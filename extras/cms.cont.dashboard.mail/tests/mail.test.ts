import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms, sender } from "../plugin.ts";

const render = async (settings: Record<string, unknown>, superuser = true) => {
  const ctx = { lang: "en", userId: 1, user: superuser ? { superuser: 1 } : null, req: { appUrl: "/", url: new URL("http://x/home") }, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const app = { db: { query: () => Promise.resolve([]) }, t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
  const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => settings[key] }) };
  return String(await cms.node.render(node as never, { ctx } as never));
};

test("a visitor sees no mailbox", async () => {
  assertStringIncludes(await render({ host: "imap.example.com", user: "a@example.com", pass: "x" }, false), "Only for administrators.");
});

test("an incomplete account: the tile says what is missing, and never shows the password", async () => {
  const out = await render({ host: "imap.example.com", pass: "secret" });
  assertStringIncludes(out, "Add host, user and password");
  assertEquals(out.includes("secret"), false);
});

test("without a host and no Gmail connected, the tile links to connect one", async () => {
  assertStringIncludes(await render({}), "/oauth/grant/google?scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fgmail.readonly&amp;return_to=%2Fhome");
});

test("sender takes the name, else the address", () => {
  assertEquals([sender('"Doe, Jane" <j@x.ch>'), sender("<j@x.ch>"), sender("j@x.ch"), sender()], ["Doe, Jane", "j@x.ch", "j@x.ch", ""]);
});

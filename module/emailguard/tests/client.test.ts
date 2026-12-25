import { test } from "node:test";
import { ResHtml } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { protect } from "../plugin.ts";

/** The client script against a stub DOM: proves the two halves agree, not just the encoding. */
test("emailguard: pub/main.js restores what the server encoded", async () => {
  const html = new ResHtml();
  html.content = '<a href="mailto:info@example.com?subject=Hi">mail</a><a href="/page">other</a>';
  protect(html, "/m/");

  const href = html.content.match(/href="(mailto:[^"]+)"/)![1];
  const anchor = { href, getAttribute: () => anchor.href, setAttribute: (_: string, v: string) => anchor.href = v };
  // deno-lint-ignore no-explicit-any
  const g = globalThis as any, { document } = g;
  g.document = {
    querySelector: () => ({ textContent: JSON.stringify(html.jsData) }),
    querySelectorAll: () => [anchor],
  };
  await import("../pub/main.js").finally(() => g.document = document);

  assertEquals(anchor.href, "mailto:info@example.com?subject=Hi");
});

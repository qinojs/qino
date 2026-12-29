import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { cms, parse, quote } from "../plugin.ts";

import type { App } from "@qino/qino";

const answer = (price: number) => Response.json({ chart: { result: [{ meta: {
  symbol: "^GSPC", shortName: "S&P 500", currency: "USD", regularMarketPrice: price, chartPreviousClose: 7400, regularMarketTime: 1796420725,
} }] } });

test("quote reads price, previous close and time, and caches per app", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => (calls++, answer(7297))) as typeof fetch;
  try {
    const app = {} as App;
    assertEquals(await quote(app, "^GSPC"), { name: "S&P 500", price: 7297, prev: 7400, currency: "USD", time: 1796420725000 });
    await quote(app, "^GSPC");
    assertEquals(calls, 1);
    await quote({} as App, "^GSPC");
    assertEquals(calls, 2);
  } finally {
    globalThis.fetch = real;
  }
});

test("quote fails without a price and tries again next time", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ chart: { result: null } })) as typeof fetch;
  try {
    const app = {} as App;
    assertEquals(await quote(app, "NOPE").catch((e) => e instanceof Error), true);
    globalThis.fetch = (async () => answer(1)) as typeof fetch;
    assertEquals((await quote(app, "NOPE")).price, 1);
  } finally {
    globalThis.fetch = real;
  }
});

test("parse reads symbols with optional labels and drops the rest", () => {
  assertEquals(parse("BTC-USD:Bitcoin, CHFUSD=X ,GC=F:Gold: spot, , no way"), [["BTC-USD", "Bitcoin"], ["CHFUSD=X", ""], ["GC=F", "Gold: spot"]]);
});

test("render handles missing market timestamp without showing 1970", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ chart: { result: [{ meta: { symbol: "X", currency: "USD", regularMarketPrice: 100 } }] } })) as typeof fetch;
  try {
    const ctx = { lang: "en", res: { html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
    const app = { t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
    const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => key === "symbols" ? "X" : "" }) };
    const html = String(await cms.node.render(node as never, { ctx } as never));
    assertEquals(html.includes("1970-01-01"), false);
  } finally { globalThis.fetch = real; }
});

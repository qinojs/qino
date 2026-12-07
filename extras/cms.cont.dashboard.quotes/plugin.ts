import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const NAME = "cms.cont.dashboard.quotes";
/** A quote is shared by every tile of the app and fetched at most every 30 seconds. */
const TTL = 30_000;
/** Yahoo Finance's chart endpoint: no key, every kind of symbol (not an official API). */
const SOURCE = "https://query1.finance.yahoo.com/v8/finance/chart/";

const settingsSchema = {
  properties: {
    symbols: {
      type: "string", default: "BTC-USD",
      description: "Yahoo Finance symbols, comma-separated, each with an optional label after a colon: "
        + "BTC-USD:Bitcoin, CHFUSD=X, GC=F:Gold, ^GSPC:S&P 500, ^IXIC:Nasdaq",
    },
    title: { type: "string", description: "Heading of the tile." },
  },
};

/** "GC=F:Gold, ^GSPC" → [["GC=F", "Gold"], ["^GSPC", ""]]; anything but a symbol is dropped. */
export const parse = (list: string): [string, string][] =>
  list.split(",").map((entry): [string, string] => {
    const [symbol, ...label] = entry.split(":");
    return [symbol.trim(), label.join(":").trim()];
  }).filter(([symbol]) => /^[A-Za-z0-9.^=-]+$/.test(symbol));

export type Quote = { name: string; price: number; prev: number; currency: string; time: number };

const quotes = new WeakMap<App, Map<string, { at: number; quote: Promise<Quote> }>>();

/** The latest price of `symbol`, with the previous close to compare. */
export function quote(app: App, symbol: string): Promise<Quote> {
  let map = quotes.get(app);
  if (!map) quotes.set(app, map = new Map());
  const hit = map.get(symbol);
  if (hit && Date.now() - hit.at < TTL) return hit.quote;
  const quote = load(symbol);
  quote.catch(() => map.delete(symbol)); // try again on the next render
  map.set(symbol, { at: Date.now(), quote });
  return quote;
}

async function load(symbol: string): Promise<Quote> {
  const res = await fetch(`${SOURCE}${encodeURIComponent(symbol)}?range=1d&interval=1d`, {
    headers: { "user-agent": "Mozilla/5.0" }, // the endpoint refuses clients without one
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Yahoo Finance: ${res.status} for ${symbol}`);
  const meta = (await res.json())?.chart?.result?.[0]?.meta;
  if (typeof meta?.regularMarketPrice !== "number") throw new Error(`Yahoo Finance: no price for ${symbol}`);
  return {
    name: String(meta.shortName ?? meta.symbol ?? symbol),
    price: meta.regularMarketPrice,
    prev: Number(meta.chartPreviousClose ?? meta.previousClose ?? meta.regularMarketPrice),
    currency: String(meta.currency ?? ""),
    time: Number(meta.regularMarketTime ?? 0) * 1000,
  };
}

/** Small prices (exchange rates) need more digits. */
function money(lang: string | undefined, currency: string, price: number) {
  const digits = { maximumFractionDigits: price < 10 ? 4 : 2, minimumFractionDigits: price < 10 ? 4 : 2 };
  try { return new Intl.NumberFormat(lang, { style: "currency", currency, ...digits }); }
  catch { return new Intl.NumberFormat(lang, digits); }
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  const list = parse(String(node.settings.symbols() || "BTC-USD"));
  const quoted = await Promise.all(list.map(([symbol]) => quote(node.app, symbol).catch((e) => console.warn(NAME, e.message))));
  u2.assets(ctx, ["class/card/card.css", "el/time/time.js"]);
  const pct = new Intl.NumberFormat(ctx.lang, { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "always" });
  const title = String(node.settings.title() || "");
  const rows = list.map(([symbol, label], i) => {
    const q = quoted[i];
    if (!q) return html.async`<tr><th>${label || symbol}<td>${t`Price unavailable`}</tr>`;
    const change = q.prev ? q.price / q.prev - 1 : 0;
    return html`<tr>
      <th>${label || q.name}<small><u2-time datetime=${new Date(q.time).toISOString()} type=relative></u2-time></small>
      <td><data class=-price value=${q.price}>${money(ctx.lang, q.currency, q.price).format(q.price)}</data>
        <small class=${change < 0 ? "-down" : "-up"}>${change < 0 ? "▼" : "▲"} ${pct.format(change)}</small>
    </tr>`;
  });
  return html.async`<article class=u2-card>
    ${title ? html`<header class=-head>${title}</header>` : ""}
    <div class=-body><table>${rows}</table></div>
  </article>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};

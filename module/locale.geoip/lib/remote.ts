// The countries another app knows (its module locale.geoip.server). Answers are kept per block of
// addresses, and only the block is sent: the server never sees who visited.
import { errMsg } from "@qino/qino";

import { parseIp } from "./table.ts";

/** Below the server's address. POST a JSON list of addresses, the answer lists their countries. */
export const ROUTE = "locale.geoip.server";
/** Addresses per request, and blocks kept in memory (~100 bytes each). */
export const MAX = 5000;
const WAIT = 100; // ms

/** First address of the /24 (IPv4) or /48 (IPv6): smaller ones are hardly ever in another country. */
export function block(ip: string): string | undefined {
  const n = parseIp(ip);
  if (n === undefined) return;
  if (typeof n === "number") return `${n >>> 24}.${n >>> 16 & 255}.${n >>> 8 & 255}.0`;
  return [48n, 32n, 16n].map((bits) => (n >> bits & 0xffffn).toString(16)).join(":") + "::";
}

export class Remote {
  #url: string;
  #known = new Map<string, string | undefined>(); // oldest first
  #failing = false;
  constructor(url: string) {
    this.#url = url.replace(/\/?$/, "/") + ROUTE;
  }

  /** Asks for the blocks not known yet, but does not wait long: a late answer serves the next lookup. */
  async lookup(ips: Iterable<string>): Promise<(ip: string) => string | undefined> {
    const blocks = new Set<string>();
    for (const ip of ips) {
      const b = block(ip);
      if (b && !this.#known.has(b)) blocks.add(b);
    }
    if (blocks.size) await Promise.race([this.#ask([...blocks].slice(0, MAX)), new Promise((r) => setTimeout(r, WAIT))]);
    return (ip) => this.#known.get(block(ip) ?? "");
  }

  async #ask(blocks: string[]) {
    try {
      const res = await fetch(this.#url, { method: "POST", body: JSON.stringify(blocks), signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const countries = await res.json();
      if (countries?.length !== blocks.length) throw new Error("not an answer");
      blocks.forEach((b, i) => this.#known.set(b, /^[A-Z]{2}$/.test(countries[i]) ? countries[i] : undefined));
      for (const b of this.#known.keys()) {
        if (this.#known.size <= MAX) break;
        this.#known.delete(b);
      }
      this.#failing = false;
    } catch (e) {
      if (!this.#failing) console.error(`[locale.geoip] ${this.#url}:`, errMsg(e)); // once, not on every lookup
      this.#failing = true;
    }
  }

  clear(): void {
    this.#known.clear();
  }
}

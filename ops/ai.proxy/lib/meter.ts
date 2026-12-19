import { AsyncLocalStorage } from "node:async_hooks";

import { month } from "./clients.ts";

import type { App } from "@qino/qino";
import type { Caller } from "./clients.ts";

type Call = { id: number; input: number; output: number; error?: string };

/** What one proxied request uses. ai reports its calls as events, so the request is found by context. */
export class Meter {
  static #current = new AsyncLocalStorage<Meter>();
  static get current(): Meter | undefined { return this.#current.getStore(); }

  input = 0;
  output = 0;
  #caller: Caller;
  #counted = Promise.withResolvers<void>();

  constructor(caller: Caller) { this.#caller = caller; }

  run<T>(fn: () => T): T { return Meter.#current.run(this, fn); }

  /** The use of a successful request, once it is noted: its event comes a little after the answer. */
  async usage(): Promise<{ input: number; output: number }> {
    let timer;
    await Promise.race([this.#counted.promise, new Promise((done) => timer = setTimeout(done, 1000))]); // a listener before may have failed
    clearTimeout(timer);
    return { input: this.input, output: this.output };
  }

  /** A failed attempt counts if the provider still reported what it used. */
  async count(app: App, { id, input, output, error }: Call): Promise<void> {
    this.input += input;
    this.output += output;
    try { if (error === undefined || input || output) await this.#note(app, { id, input, output }); }
    finally { if (error === undefined) this.#counted.resolve(); }
  }

  async #note({ db }: App, { id, input, output }: Call) {
    const price = await db.row`SELECT cost_input, cost_output FROM ai_model_provider WHERE id = ${id}`;
    const unpriced = Number((!!input && price?.cost_input == null) || (!!output && price?.cost_output == null));
    const cost = (input * Number(price?.cost_input ?? 0) + output * Number(price?.cost_output ?? 0)) / 1e6;
    const { client, user } = this.#caller, now = month();
    const add = async () => (await db.exec`UPDATE ai_proxy_usage SET calls = calls + 1, unpriced = unpriced + ${unpriced}, cost = cost + ${cost}
      WHERE client_id = ${client} AND name = ${user} AND month = ${now}`).affectedRows;
    if (await add()) return;
    await db.table("ai_proxy_usage").insert({ client_id: client, name: user, month: now, calls: 1, unpriced, cost })
      .catch(async (e) => { if (!await add()) throw e; }); // another call of the same user was first
  }
}

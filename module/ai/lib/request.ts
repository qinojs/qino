// deno-lint-ignore-file no-explicit-any
import { errMsg, sql } from "@qino/qino";

import type { App } from "@qino/qino";

/** What an adapter gets per call: the model and a fetch bound to its provider. */
export type Call = {
  /** The app the call runs for, also where no request is (cron, background work) */
  app: App;
  provider: string;
  endpoint: string;
  /** The model's name at the provider */
  model: string;
  /** The provider's key in core.keys, empty for keyless (local) providers */
  key: string;
  /** Fetch `path` below the endpoint; throws an AiError unless ok. The provider's timeout counts
   *  silence, not length: every chunk of the body restarts it. */
  fetch(path: string, init?: RequestInit): Promise<Response>;
  /** Report the usage: tokens, characters, seconds (transcription) or images generated. */
  usage(input?: number, output?: number): void;
};

/** A provider type (`ai_provider.type`): one function per capability it serves natively. */
export type Adapter = Record<string, (call: Call, input: any) => Promise<unknown>>;

/** How a capability is served: needs derived from the input, ways through another capability. */
export type Capability = {
  needs?: (input: any) => string[];
  /** Answers of different models don't mix (embeddings): fall back only between one model's providers;
   *  a pinned model binds, its offers count even when switched off. */
  oneModel?: boolean;
  via?: Record<string, (input: any, next: (input: any) => Promise<any>) => Promise<unknown>>;
};

/**
 * `modelProvider` goes first, then `model`; both can fall back. `needs` are capabilities the model
 * must also have. `signal` cancels without fallback. `prefer` weighs the candidates: `cost`
 * (cheaper is better), `speed`, `quality` (the score named like the capability, as `image`, where
 * there is one, else `intelligence`) and any score of the models (`coding` …), e.g.
 * `{ coding: 9, cost: 5, speed: 1 }`. Without it: `{ quality: 2, cost: 1, speed: 1 }`.
 */
export type Opts = { model?: string; modelProvider?: number; needs?: string[]; prefer?: Record<string, number>; signal?: AbortSignal;
  onResponse?: (response: Response) => void };

/** `status` as HTTP: 502 unreachable, 504 timed out. `final`: the caller already got part of the
 *  answer, so no other model may take over. */
export class AiError extends Error {
  status?: number;
  final?: boolean;
  constructor(message: string, status?: number, final?: boolean) {
    super(message);
    this.status = status;
    this.final = final;
  }
}

type Candidate = {
  id: number; model_id: number; model: string; provider_model: string; provider: string; type: string; endpoint: string; timeout_ms: number;
  cost: number | null; speed: number | null;
  /** The weighted `prefer`, 0 … sum of the weights */
  rank: number;
};

const COOLDOWN = 60_000;
// resting until: an offer by its id, a whole provider by its name
const cooldowns = new WeakMap<object, Map<number | string, number>>();

/** What rests now and until when (ms): an offer by its id, a whole provider by its name. */
export function resting(app: App): Map<number | string, number> {
  const now = Date.now();
  return new Map([...cooldowns.get(app) ?? []].filter(([, until]) => until > now));
}

/**
 * Serve `capability`: the candidates (see `candidates`) one after the other, a provider whose adapter
 * lacks the capability through the capability's `via`; then the `via` capabilities themselves. Every
 * failure falls back to the next; overloaded providers rest for a while.
 */
export async function request(app: App, capability: string, input: unknown, opts: Opts = {}, chain: string[] = []): Promise<any> {
  if (!app.modules.linked("ai")) throw new AiError('module "ai" is not loaded');
  opts.signal?.throwIfAborted();
  const types = adapters(app);
  chain = [...chain, capability];
  const via = definitions(app, capability).flatMap((def) => Object.entries(def.via ?? {})).filter(([c]) => !chain.includes(c));
  const cooling = cooldowns.getOrInsertComputed(app, () => new Map());
  const errors: string[] = [];
  const stop = (e: unknown) => (e instanceof AiError && e.final) || opts.signal?.aborted;

  for (const candidate of await candidates(app, capability, input, opts)) {
    if (Math.max(cooling.get(candidate.id) ?? 0, cooling.get(candidate.provider) ?? 0) > Date.now()) continue;
    const adapter = types[candidate.type] ?? {};
    const [through, convert] = via.find(([c]) => adapter[c]) ?? [];
    if (!adapter[capability] && !convert) continue;
    // every attempt is reported (`ai:call`), so others can measure speed and reliability
    const start = performance.now(), used = { input: 0, output: 0 };
    const report = (error?: unknown) => app.fire("ai:call", {
      capability, id: candidate.id, model: candidate.model, provider: candidate.provider,
      ms: Math.round(performance.now() - start), ...used, error: error === undefined ? undefined : errMsg(error),
    }).catch(console.error);
    try {
      const call = await bind(app, candidate, used, opts.signal, opts.onResponse);
      const result = await (adapter[capability] ? adapter[capability](call, input) : convert!(input, (i) => adapter[through!](call, i)));
      report();
      // a text answer names its model, so a caller can stay with it (the provider's prompt cache), and the
      // model at its provider (ai_model_provider) that answered
      if (capability !== "text") return result;
      return { ...result as object, model: candidate.model, modelProvider: candidate.id };
    } catch (e) {
      report(e);
      if (stop(e)) throw e;
      if (e instanceof AiError && (e.status === 429 || (e.status ?? 0) >= 500)) cooling.set(candidate.id, Date.now() + COOLDOWN);
      if (e instanceof AiError && e.status === 402) cooling.set(candidate.provider, Date.now() + COOLDOWN); // out of credit: the whole account
      errors.push(`${candidate.provider}/${candidate.model}: ${errMsg(e)}`);
    }
  }
  for (const [through, convert] of via) {
    try { return await convert(input, (i) => request(app, through, i, opts, chain)); }
    catch (e) {
      if (stop(e)) throw e;
      errors.push(errMsg(e));
    }
  }
  throw new AiError(errors.join("; ") || `No model for "${capability}"`);
}

/** The provider types of all linked modules, by `ai_provider.type`. */
export const adapters = (app: App): Record<string, Adapter> => Object.assign({}, ...app.modules.linked().map((mod) => mod.plugin.aiAdapters));

const definitions = (app: App, capability: string): Capability[] => app.modules.linked().flatMap((mod) => mod.plugin.aiCapabilities?.[capability] ?? []);

/**
 * Who would serve `capability` for `input`, in the order `request` tries them: enabled models that have
 * it and every need, fit the input's size, by the weighted `prefer`. Each criterion is scaled
 * between the candidates' worst (0) and best (1) — cost (3:1 input/output blend) and speed by
 * ratio (log) and without the outer tenth on each side, scores as they are; unknown counts as worst.
 */
export async function candidates(app: App, capability: string, input: unknown, { model, modelProvider, needs: wanted = [], prefer }: Opts = {}): Promise<Candidate[]> {
  const defs = definitions(app, capability), one = defs.some((def) => def.oneModel);
  const needs = [...new Set([...wanted, ...defs.flatMap((def) => def.needs?.(input) ?? [])])];
  // a rough size in tokens, so models with a too small context are left out (data URLs don't count)
  const size = Math.ceil((JSON.stringify(input, (_, v) => typeof v === "string" && v.startsWith("data:") ? "" : v)?.length ?? 0) / 4);
  const rows = await app.db.query<Candidate>`
    SELECT mp.id, m.id AS model_id, m.name AS model, mp.provider_model, p.name AS provider, p.type, p.endpoint, p.timeout_ms,
      (mp.cost_input * 3 + mp.cost_output) / 4 AS cost, mp.speed
    FROM ai_model_capability c
    JOIN ai_model m ON m.id = c.model_id
    JOIN ai_model_provider mp ON mp.model_id = m.id
    JOIN ai_provider p ON p.id = mp.provider_id
    WHERE c.capability = ${capability} AND (mp.enabled = ${true}${one && model ? sql` OR m.name = ${model}` : sql``})
      AND (m.context_length IS NULL OR m.context_length >= ${size})
    ${needs.length ? sql`AND (SELECT COUNT(*) FROM ai_model_capability n WHERE n.model_id = m.id AND ${sql.in("n.capability", needs)}) = ${needs.length}` : sql``}`;
  const metrics = [...new Set([capability, "intelligence", ...Object.keys(prefer ?? {})])].filter((k) => k !== "cost" && k !== "speed" && k !== "quality");
  const scores = new Map((rows.length
    ? await app.db.query`SELECT model_id, metric, value FROM ai_model_score WHERE ${sql.in("model_id", new Set(rows.map((r) => r.model_id)))} AND ${sql.in("metric", metrics)}`
    : []).map((s) => [`${s.model_id} ${s.metric}`, Number(s.value)]));
  // quality: the capability's own benchmark (image, speak) where there is one, else intelligence
  const quality = rows.some((r) => scores.has(`${r.model_id} ${capability}`)) ? capability : "intelligence";
  const weights = Object.entries(prefer ?? { quality: 2, cost: 1, speed: 1 }).map(([k, w]) => [k === "quality" ? quality : k, w] as const);
  // $0.10 → $1 is the step $1 → $10 is; free (0) counts as a thousandth of a dollar
  const scaled = (r: Candidate, k: string) => {
    const ratio = k === "cost" || k === "speed", v = ratio ? r[k] : scores.get(`${r.model_id} ${k}`);
    return v == null ? undefined : ratio ? Math.log(Math.max(v, 1e-3)) : v;
  };
  for (const r of rows) r.rank = 0;
  for (const [k, weight] of weights) {
    const known = rows.map((r) => scaled(r, k)).filter((v) => v != null).sort((a, b) => a - b);
    // a few free or very dear offers would squeeze the prices of all others together
    const outer = k === "cost" || k === "speed" ? Math.floor(known.length / 10) : 0;
    const min = known[outer], max = known[known.length - 1 - outer];
    for (const r of rows) {
      const v = scaled(r, k);
      if (v == null) continue;
      const share = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 1;
      r.rank += weight * (k === "cost" ? 1 - share : share);
    }
  }
  rows.sort((a, b) => b.rank - a.rank || a.id - b.id);
  const list = model ? [...rows.filter((c) => c.model === model), ...rows.filter((c) => c.model !== model)] : rows;
  const pinned = modelProvider ? list.findIndex((c) => c.id === modelProvider) : -1;
  if (pinned > 0) list.unshift(...list.splice(pinned, 1));
  return one ? list.filter((c) => c.model === (model ?? list[0]?.model)) : list;
}

/** A `Call` to the candidate's provider, its usage added to `used`. */
export async function bind(app: App, candidate: Pick<Candidate, "provider" | "endpoint" | "model" | "provider_model" | "timeout_ms">, used: { input: number; output: number }, signal?: AbortSignal,
  onResponse?: (response: Response) => void): Promise<Call> {
  return {
    app,
    provider: candidate.provider,
    endpoint: candidate.endpoint,
    model: candidate.provider_model || candidate.model,
    key: String(await app.settings.core.keys[candidate.provider] ?? ""),
    fetch: async (path, init) => {
      const ms = candidate.timeout_ms || 60000;
      const idle = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = () => {
        clearTimeout(timer);
        timer = setTimeout(() => idle.abort(new AiError(`No answer for ${ms / 1000}s`, 504)), ms);
      };
      wait();
      const res = await fetch(candidate.endpoint.replace(/\/+$/, "") + path, { ...init, signal: signal ? AbortSignal.any([idle.signal, signal]) : idle.signal })
        .catch((e) => {
          clearTimeout(timer);
          throw e instanceof AiError || signal?.aborted ? e : new AiError(errMsg(e), 502);
        });
      onResponse?.(res.clone());
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        clearTimeout(timer);
        throw new AiError(`HTTP ${res.status}: ${text.slice(0, 300).trim()}`, res.status);
      }
      const body = res.body?.pipeThrough(new TransformStream({ transform: (chunk, out) => (wait(), out.enqueue(chunk)), flush: () => clearTimeout(timer), cancel: () => clearTimeout(timer) }));
      return new Response(body, res);
    },
    usage: (input = 0, output = 0) => {
      used.input += input;
      used.output += output;
    },
  };
}

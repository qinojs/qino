import { errMsg, randB64 } from "@qino/qino";

import type { App } from "@qino/qino";

type Job = { until: number; done?: boolean; result?: unknown; error?: string };
const LIMIT = 15 * 60_000;
const jobs = new WeakMap<App, Map<string, Job>>();

/** Runs on after the request: a design takes longer than a connection may be silent. */
export function start(app: App, work: (signal: AbortSignal) => Promise<unknown>): string {
  const all = jobs.get(app) ?? new Map<string, Job>(), id = randB64(16), job: Job = { until: Date.now() + 2 * LIMIT };
  jobs.set(app, all);
  for (const [key, { until }] of all) if (until < Date.now()) all.delete(key);
  all.set(id, job);
  work(AbortSignal.timeout(LIMIT)).then((result) => { job.result = result; }, (e) => {
    console.error("[cms.layout.studio.1]", e);
    job.error = app.dev ? errMsg(e) : "failed";
  }).finally(() => { job.done = true; });
  return id;
}

/** Undefined for one that is not known (any more). */
export const follow = (app: App, id: string) => {
  const job = jobs.get(app)?.get(id);
  return job && { done: !!job.done, result: job.result, error: job.error };
};

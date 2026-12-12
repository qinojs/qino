import { fs } from "@qino/qino";
import { homedir } from "node:os";
import process from "node:process";
import { join } from "node:path";

import { win } from "./window.ts";

import type { Limits } from "./window.ts";

/** Only the end of a log is read: the last limits are there. */
const TAIL = 512 * 1024;
/** How many logs to look through, newest first, before giving up. */
const FILES = 20;
const USAGE = "https://chatgpt.com/backend-api/wham/usage";

type Win = { used_percent: number; limit_window_seconds: number; reset_at: number };
type Logged = { used_percent: number; window_minutes: number; resets_at: number };

/** Codex's limits: asked live with the CLI's login, else the last ones it logged. */
export async function codex(home = process.env.CODEX_HOME || join(homedir(), ".codex")): Promise<Limits | undefined> {
  return await live(home).catch((e) => void console.warn("codex limits:", e.message)) ?? await logged(join(home, "sessions"));
}

/** The login is only read: refreshing it would sign the CLI out. */
async function live(home: string): Promise<Limits | undefined> {
  const tokens = JSON.parse(await fs.text(join(home, "auth.json"))).tokens;
  if (!tokens?.access_token) return;
  const res = await fetch(USAGE, {
    headers: { authorization: `Bearer ${tokens.access_token}`, "chatgpt-account-id": tokens.account_id ?? "" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${res.status}`);
  const { plan_type, rate_limit } = await res.json();
  const one = (w?: Win) => w && win(w.limit_window_seconds / 60, w.used_percent, w.reset_at * 1000);
  return { plan: plan_type, windows: [one(rate_limit?.primary_window), one(rate_limit?.secondary_window)].filter((w) => !!w), at: Date.now() };
}

/** Logs lie in sessions/YYYY/MM/DD under their start time, but a resumed session writes on:
 *  the last written log has the latest limits. */
export async function logged(dir: string): Promise<Limits | undefined> {
  const logs = await Promise.all((await files(dir)).map(async (path) => ({ path, mtime: await fs.mtime(path, { ttl: 0 }) ?? 0 })));
  for (const { path } of logs.sort((a, b) => b.mtime - a.mtime).slice(0, FILES)) {
    const found = await fromLog(path);
    if (found) return found;
  }
}

async function files(dir: string): Promise<string[]> {
  const list = await fs.list(dir).catch(() => []);
  const nested = await Promise.all(list.map((e) => e.isDirectory ? files(join(dir, e.name)) : e.name.endsWith(".jsonl") ? [join(dir, e.name)] : []));
  return nested.flat();
}

async function fromLog(path: string): Promise<Limits | undefined> {
  const size = await fs.size(path, { ttl: 0 }) ?? 0;
  const text = await new Response(await fs.stream(path, { start: Math.max(0, size - TAIL) })).text();
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits":{')) continue;
    try {
      const { timestamp, payload } = JSON.parse(lines[i]);
      const { primary, secondary, plan_type } = payload.rate_limits;
      const one = (w?: Logged) => w && win(w.window_minutes, w.used_percent, w.resets_at * 1000);
      return { plan: plan_type, windows: [one(primary), one(secondary)].filter((w) => !!w), at: Date.parse(timestamp) };
    } catch { /* first line of the tail is cut */ }
  }
}

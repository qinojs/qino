import { fs } from "@qino/qino";
import { homedir } from "node:os";
import { join } from "node:path";

import { win } from "./window.ts";

import type { Limits, Window } from "./window.ts";

const SUMMARY = "exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary";
const MINUTES: Record<string, number> = { "5h": 300, weekly: 10080 };

type Bucket = { window?: string; displayName?: string; remainingFraction?: number; resetTime?: string };
type Group = { displayName?: string; buckets?: Bucket[] };

/** Antigravity's quotas, asked from its running hub (`agy --hub`) on this machine: per group of
 *  models a 5-hour and a weekly limit. */
export async function antigravity(dir = join(homedir(), ".gemini", "antigravity", "daemon")): Promise<Limits | undefined> {
  const hubs = (await fs.list(dir).catch(() => [])).filter((e) => /^hub_\d+\.json$/.test(e.name));
  const dated = await Promise.all(hubs.map(async (e) => ({ path: join(dir, e.name), mtime: await fs.mtime(join(dir, e.name), { ttl: 0 }) ?? 0 })));
  for (const { path } of dated.sort((a, b) => b.mtime - a.mtime)) {
    const groups = await ask(path).catch(() => undefined); // an old file of a hub no longer running
    if (groups) return { windows: windows(groups), at: Date.now() };
  }
}

async function ask(path: string): Promise<Group[]> {
  const { httpPort, csrfToken } = JSON.parse(await fs.text(path));
  const res = await fetch(`http://127.0.0.1:${httpPort}/${SUMMARY}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-codeium-csrf-token": csrfToken },
    body: "{}",
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`antigravity limits: ${res.status}`);
  return (await res.json()).response?.groups ?? [];
}

/** Short windows first, as with the other tools. */
export function windows(groups: Group[]): Window[] {
  return groups.flatMap(({ displayName: group, buckets = [] }) =>
    buckets.filter((b) => typeof b.remainingFraction === "number" && MINUTES[b.window ?? ""])
      .map((b) => ({ ...win(MINUTES[b.window!], (1 - b.remainingFraction!) * 100, Date.parse(b.resetTime ?? "")), group }))
      .sort((a, b) => a.length - b.length));
}

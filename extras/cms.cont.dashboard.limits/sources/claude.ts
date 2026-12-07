import { fs } from "@qino/qino";
import { homedir } from "node:os";
import process from "node:process";
import { join } from "node:path";

import { win } from "./window.ts";

import type { Limits } from "./window.ts";

const USAGE = "https://api.anthropic.com/api/oauth/usage";
/** The windows worth showing, in this order: minutes, and what a window covers if not everything. */
const WINDOWS: Record<string, [number, string?]> = { five_hour: [300], seven_day: [10080], seven_day_opus: [10080, "Opus"], seven_day_sonnet: [10080, "Sonnet"] };

/** Claude's plan limits, asked with Claude Code's login. Read only: refreshing it would sign
 *  Claude Code out; an expired login waits until Claude Code renews it. */
export async function claude(home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude")): Promise<Limits | undefined> {
  const login = JSON.parse(await fs.text(join(home, ".credentials.json"))).claudeAiOauth;
  if (!login?.accessToken || login.expiresAt < Date.now()) return;
  const res = await fetch(USAGE, {
    headers: { authorization: `Bearer ${login.accessToken}`, "anthropic-beta": "oauth-2025-04-20" },
    signal: AbortSignal.timeout(5000),
  });
  // asked too often (Claude Code asks too): wait as told, else five minutes
  if (res.status === 429) throw Object.assign(new Error("claude limits: 429"), { retry: (Number(res.headers.get("retry-after")) || 300) * 1000 });
  if (!res.ok) throw new Error(`claude limits: ${res.status}`);
  const usage = await res.json();
  const windows = Object.entries(WINDOWS).filter(([key]) => typeof usage[key]?.utilization === "number")
    .map(([key, [minutes, suffix]]) => win(minutes, usage[key].utilization, Date.parse(usage[key].resets_at), suffix));
  return { plan: login.subscriptionType, windows, at: Date.now() };
}

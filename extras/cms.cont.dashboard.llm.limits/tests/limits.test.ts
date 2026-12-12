import { test } from "node:test";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertEquals } from "@qino/qino/tests";

import { elapsed, left, limits, only, pace, SOURCES, used } from "../plugin.ts";
import { windows } from "../sources/antigravity.ts";
import { claude } from "../sources/claude.ts";
import { codex, logged } from "../sources/codex.ts";

const line = (pct: number, timestamp: string) => JSON.stringify({
  timestamp,
  type: "event_msg",
  payload: { type: "token_count", rate_limits: {
    primary: { used_percent: pct, window_minutes: 300, resets_at: 1796598324 },
    secondary: { used_percent: 65, window_minutes: 10080, resets_at: 1796891427 },
    plan_type: "plus",
  } },
});

/** A temporary folder, removed after `fn`. */
async function inTmp(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "limits-"));
  try { await fn(dir); } finally { await rm(dir, { recursive: true }); }
}

/** `fetch` answers with `body` while `fn` runs. */
async function answering(body: unknown, fn: (calls: Request[]) => Promise<void>) {
  const real = globalThis.fetch, calls: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => (calls.push(new Request(input, init)), Response.json(body))) as typeof fetch;
  try { await fn(calls); } finally { globalThis.fetch = real; }
}

test("codex logs: the last entry of the last written log, also of a resumed older session", () => inTmp(async (home) => {
  const old = join(home, "sessions/2026/11/20"), now = join(home, "sessions/2026/12/06");
  await mkdir(old, { recursive: true });
  await mkdir(now, { recursive: true });
  await writeFile(join(now, "b.jsonl"), line(3, "2026-12-06T09:00:00Z") + "\n" + line(4, "2026-12-06T09:05:00Z") + "\n");
  await writeFile(join(now, "c.jsonl"), '{"type":"session_meta"}\n'); // nothing logged yet
  await writeFile(join(old, "a.jsonl"), line(7, "2026-12-07T08:00:00Z") + "\n");
  await utimes(join(now, "b.jsonl"), 1000, 1000);
  await utimes(join(old, "a.jsonl"), 2000, 2000);
  await utimes(join(now, "c.jsonl"), 3000, 3000);
  const l = await logged(join(home, "sessions"));
  assertEquals(l?.windows, [
    { label: "5 h", used: 7, length: 18_000_000, resets: 1796598324000 },
    { label: "7 d", used: 65, length: 604_800_000, resets: 1796891427000 },
  ]);
  assertEquals(l?.plan, "plus");
  assertEquals(l?.at, Date.parse("2026-12-07T08:00:00Z"));
}));

test("codex: live with the CLI's login, logs without one", () => inTmp(async (home) => {
  assertEquals(await codex(home), undefined);
  await writeFile(join(home, "auth.json"), JSON.stringify({ tokens: { access_token: "a", account_id: "acc" } }));
  await answering({ plan_type: "plus", rate_limit: {
    primary_window: { used_percent: 4, limit_window_seconds: 18000, reset_at: 1796656334 },
    secondary_window: { used_percent: 65, limit_window_seconds: 604800, reset_at: 1796891427 },
  } }, async (calls) => {
    const l = await codex(home);
    assertEquals(l?.windows.map((w) => [w.label, w.used]), [["5 h", 4], ["7 d", 65]]);
    assertEquals(calls[0].headers.get("authorization"), "Bearer a");
    assertEquals(calls[0].headers.get("chatgpt-account-id"), "acc");
  });
}));

test("claude: the known windows with Claude Code's login, nothing once it expired", () => inTmp(async (home) => {
  const login = (expiresAt: number) => writeFile(join(home, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "t", expiresAt, subscriptionType: "pro" } }));
  await answering({
    five_hour: { utilization: 20, resets_at: "2026-12-07T15:39:59Z" },
    seven_day: { utilization: 18, resets_at: "2026-12-13T16:59:59Z" },
    seven_day_opus: null,
  }, async (calls) => {
    await login(Date.now() + 60_000);
    const l = await claude(home);
    assertEquals(l?.plan, "pro");
    assertEquals(l?.windows, [
      { label: "5 h", used: 20, length: 18_000_000, resets: Date.parse("2026-12-07T15:39:59Z") },
      { label: "7 d", used: 18, length: 604_800_000, resets: Date.parse("2026-12-13T16:59:59Z") },
    ]);
    await login(Date.now() - 1);
    assertEquals(await claude(home), undefined);
    assertEquals(calls.length, 1);
  });
}));

test("antigravity: a 5-hour and a weekly window per group, the short one first", () => {
  const ws = windows([
    { displayName: "Gemini Models", buckets: [
      { window: "weekly", remainingFraction: 0.25, resetTime: "2026-12-12T23:43:11Z" },
      { window: "5h", remainingFraction: 0.75, resetTime: "2026-12-07T14:34:41Z" },
    ] },
    { displayName: "Claude and GPT models", buckets: [{ window: "5h", remainingFraction: 1 }, { window: "weekly" }] },
  ]);
  assertEquals(ws.map((w) => [w.group, w.label, w.used]), [
    ["Gemini Models", "5 h", 25], ["Gemini Models", "7 d", 75], ["Claude and GPT models", "5 h", 0],
  ]);
  assertEquals(ws[0].resets, Date.parse("2026-12-07T14:34:41Z"));
  assertEquals(Number.isNaN(ws[2].resets), true);
  assertEquals(only(ws, "gemini").length, 2);
  assertEquals(only(ws, "").length, 3);
});

test("elapsed is the share of the window's time passed; pace compares it with what is used", () => {
  const w = { label: "5 h", used: 40, length: 1000, resets: 10_000 };
  assertEquals(elapsed(w, 9_250), 25);
  assertEquals(elapsed(w, 20_000), 100);
  assertEquals(elapsed({ ...w, resets: NaN }), undefined);
  assertEquals([pace(20, 25), pace(30, 25), pace(40, 25), pace(40)], ["-low", "-mid", "-high", "-low"]);
});

test("used is zero once the window has reset", () => {
  const w = { label: "5 h", used: 40, length: 18_000_000, resets: 1_000_000 };
  assertEquals(used(w, 999_999), 40);
  assertEquals(used(w, 1_000_000), 0);
});

test("left is the time until the reset in its two largest units", () => {
  const min = 60_000;
  assertEquals([left(43 * min, 0), left(133 * min, 0), left(120 * min, 0), left(4560 * min, 0), left(2880 * min, 0), left(0, min)], ["43 min", "2 h 13 min", "2 h", "3 d 4 h", "2 d", "0 min"]);
});

test("limits: a failed read shows the last values; a source asking to wait is not asked before", async () => {
  const app = {} as never, good = { windows: [], at: 1 };
  let calls = 0, answer: () => Promise<typeof good> = () => Promise.resolve(good);
  SOURCES.stub = { title: "Stub", read: () => (calls++, answer()) };
  try {
    assertEquals(await limits(app, "stub"), good);
    answer = () => Promise.reject(Object.assign(new Error("429"), { retry: 60_000 }));
    const now = Date.now;
    Date.now = () => now() + 31_000; // past the usual 30 s
    try {
      assertEquals(await limits(app, "stub"), good);
      Date.now = () => now() + 62_000; // within the wait asked for
      assertEquals(await limits(app, "stub"), good);
      assertEquals(calls, 2);
    } finally { Date.now = now; }
  } finally { delete SOURCES.stub; }
});

import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import { readSystem } from "./read.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { SystemStats, Temp } from "./read.ts";

const NAME = "cms.cont.dashboard.system";
/** Shared snapshot per app, refreshed at most every 5 seconds. */
const TTL = 5_000;
const GIB = 1024 ** 3;

const settingsSchema = {
  properties: {
    title: { type: "string", description: "Heading of the tile." },
  },
};

type Entry = { until: number; stats: Promise<SystemStats> };
const cache = new WeakMap<App, Entry>();

/** Cached system snapshot per app. */
export function stats(app: App, read = readSystem): Promise<SystemStats> {
  const hit = cache.get(app);
  if (hit && Date.now() < hit.until) return hit.stats;
  const entry: Entry = { until: Date.now() + TTL, stats: read() };
  cache.set(app, entry);
  return entry.stats;
}

/** Severity class from value and `[mid, high]` thresholds. */
export const level = (val: number, mid: number, high: number): string => val >= high ? "-high" : val >= mid ? "-mid" : "-low";

/** Severity class for a temperature sensor. */
export function tempLevel(t: Temp): string {
  const [mid, high] = t.kind === "ssd" ? [55, 70] : [70, 85];
  return level(t.value, mid, high);
}

const pct = (used: number, total: number) => total > 0 ? Math.min(100, Math.max(0, used / total * 100)) : 0;
const gib = (bytes: number) => `${(bytes / GIB).toFixed(bytes >= 100 * GIB ? 0 : 1)} GiB`;

function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86_400), h = Math.floor((sec % 86_400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d} d ${h} h` : h > 0 ? `${h} h ${m} m` : `${m} m`;
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  const title = String(node.settings.title() || "").trim() || "System";
  u2.assets(ctx, ["class/card/card.css", "el/time/time.js"]);
  const head = (up?: string) => html`<header class=-head>${title}${up ? ` · ${up}` : ""}</header>`;
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head()}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");

  const s = await stats(node.app);
  const row = (label: unknown, usedPct: number, cls: string, val: string, tip: unknown) => html.async`<li class=${cls} title="${tip}">
    <span class=-label>${label}</span>
    <div class=-bar role=meter aria-valuemin=0 aria-valuemax=100 aria-valuenow=${Math.round(usedPct)} aria-valuetext="${tip}" style="--used:${usedPct.toFixed(1)}%"></div>
    <span class=-val>${val}</span>
  </li>`;

  const loadPct = pct(s.load[0], s.cores);
  const ramPct = pct(s.mem.used, s.mem.total);
  const swapPct = pct(s.mem.swapUsed, s.mem.swapTotal);
  const diskPct = s.disk ? pct(s.disk.used, s.disk.total) : 0;

  return html.async`<article class=u2-card>
    ${head(formatUptime(s.uptime))}
    <div class=-body>
      <ul>
        ${s.temps.map((temp) => {
          const max = temp.crit ?? 100;
          const p = pct(temp.value, max);
          const val = `${Math.round(temp.value)} °C`;
          const tip = temp.crit ? `${temp.label}: ${temp.value.toFixed(1)} °C (crit ${Math.round(temp.crit)} °C)` : `${temp.label}: ${temp.value.toFixed(1)} °C`;
          return row(temp.label, p, tempLevel(temp), val, tip);
        })}
        ${row(t`Load`, loadPct, level(loadPct, 50, 85), s.load[0].toFixed(2), html.async`${s.load.map((n) => n.toFixed(2)).join(" / ")} · ${s.cores} ${t`cores`}`)}
        ${row(t`RAM`, ramPct, level(ramPct, 70, 85), `${Math.round(ramPct)} %`, html.async`${gib(s.mem.used)} / ${gib(s.mem.total)} ${t`used`}`)}
        ${s.mem.swapTotal > 0 ? row(t`Swap`, swapPct, level(swapPct, 20, 50), `${Math.round(swapPct)} %`, html.async`${gib(s.mem.swapUsed)} / ${gib(s.mem.swapTotal)} ${t`used`}`) : ""}
        ${s.disk ? row(t`Disk`, diskPct, level(diskPct, 75, 90), `${Math.round(diskPct)} %`, html.async`${gib(s.disk.used)} / ${gib(s.disk.total)} ${t`used`}`) : ""}
      </ul>
      <small class=-at>${t`As of`} <u2-time datetime=${new Date(s.at).toISOString()} type=relative></u2-time></small>
    </div>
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

import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import { antigravity } from "./sources/antigravity.ts";
import { claude } from "./sources/claude.ts";
import { codex } from "./sources/codex.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Limits, Window } from "./sources/window.ts";

const NAME = "cms.cont.dashboard.llm.limits";
/** Asked at most every 30 seconds per source. */
const TTL = 30_000;

/** Where the limits come from: each reads the login of a tool on the machine running the server. */
export const SOURCES: Record<string, { title: string; read: () => Promise<Limits | undefined> }> = {
  claude: { title: "Claude", read: () => claude() },
  codex: { title: "Codex", read: () => codex() },
  antigravity: { title: "Antigravity", read: () => antigravity() },
};

const settingsSchema = {
  properties: {
    source: { type: "string", enum: Object.keys(SOURCES), default: "codex", description: "Whose limits the tile shows." },
    group: { type: "string", description: "Only the limits of model groups whose name contains this, e.g. Gemini; all if empty." },
  },
};

type Entry = { until: number; limits: Promise<Limits | undefined>; last?: Limits };
const cache = new WeakMap<App, Map<string, Entry>>();

/** The limits of `source`, shared by every tile of the app. A failed read shows the last values, their
 *  age on them; a source that asks to wait (`retry`, ms) is not asked again before. */
export function limits(app: App, source: string): Promise<Limits | undefined> {
  const map = cache.getOrInsertComputed(app, () => new Map());
  const hit = map.get(source);
  if (hit && Date.now() < hit.until) return hit.limits;
  const entry: Entry = { until: Date.now() + TTL, limits: Promise.resolve(undefined), last: hit?.last };
  entry.limits = SOURCES[source].read().then((l) => l ? entry.last = l : l, (e) => {
    console.warn(NAME, source, e.message);
    if (e.retry) entry.until = Date.now() + e.retry;
    return entry.last;
  });
  map.set(source, entry);
  return entry.limits;
}

/** A window that has ended since it was read starts again at zero. */
export const used = (w: Window, now = Date.now()): number => w.resets <= now ? 0 : w.used;

/** How much of the window's time has passed (0–100); undefined when its reset is unknown. */
export const elapsed = (w: Window, now = Date.now()): number | undefined =>
  w.resets > 0 ? Math.min(100, Math.max(0, 100 - (w.resets - now) / w.length * 100)) : undefined;

/** Used ahead of time: by more than a tenth of the window "-high", at all "-mid", else "-low". */
export const pace = (used: number, time = 100): string => used - time > 10 ? "-high" : used > time ? "-mid" : "-low";

/** Time left until `resets`, its two largest units: "3 d 4 h", "2 h 13 min", "43 min". */
export const left = (resets: number, now = Date.now()): string => {
  const min = Math.max(0, Math.round((resets - now) / 60_000)), d = Math.floor(min / 1440), h = Math.floor(min / 60) % 24;
  return d ? `${d} d${h ? ` ${h} h` : ""}` : h ? `${h} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`;
};

/** The windows of the groups whose name contains `group`, any case. */
export const only = (windows: Window[], group: string): Window[] =>
  group ? windows.filter((w) => w.group?.toLowerCase().includes(group.toLowerCase())) : windows;

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  const source = SOURCES[String(node.settings.source())] ? String(node.settings.source()) : "codex";
  u2.assets(ctx, ["class/card/card.css", "el/time/time.js"]);
  const head = (plan?: string) => html`<header class=-head>${SOURCES[source].title}${plan ? ` · ${plan}` : ""}</header>`;
  // The limits of whoever runs the server: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head()}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const l = await limits(node.app, source);
  const windows = only(l?.windows ?? [], String(node.settings.group() ?? "").trim());
  const groups = new Set(windows.map((w) => w.group));
  const rel = new Intl.RelativeTimeFormat(ctx.lang, { numeric: "auto" });
  const until = (ms: number) => {
    const min = (ms - Date.now()) / 60_000;
    return min < 60 ? rel.format(Math.round(min), "minute") : min < 2880 ? rel.format(Math.round(min / 60), "hour") : rel.format(Math.round(min / 1440), "day");
  };
  const row = (w: Window, i: number) => {
    const p = used(w), time = elapsed(w);
    const heading = groups.size > 1 && w.group !== windows[i - 1]?.group;
    const tip = html.async`${Math.round(p)} % ${t`used`}${time === undefined ? "" : html.async` · ${Math.round(time)} % ${t`of the time passed`}`}${w.resets > 0 ? html.async` · ${t`resets`} ${until(w.resets)}` : ""}`;
    return html.async`${heading ? html`<li class=-group>${w.group}</li>` : ""}<li class=${pace(p, time)} title="${tip}">
      <span class=-label>${w.label}</span>
      <div class=-bar role=meter aria-valuemin=0 aria-valuemax=100 aria-valuenow=${p} aria-valuetext="${tip}" style="--used:${p}%${time === undefined ? "" : `;--time:${time}%`}">${time === undefined ? "" : html`<small class=-left aria-hidden=true>${left(w.resets)}</small>`}</div>
    </li>`;
  };
  return html.async`<article class=u2-card>
    ${head(l?.plan)}
    <div class=-body>
      ${l && windows.length
        ? html.async`<ul>${windows.map(row)}</ul>
          <small class=-at>${t`As of`} <u2-time datetime=${new Date(l.at).toISOString()} type=relative></u2-time></small>`
        : html.async`<p>${t`No limits available. Is the tool signed in and running?`}</p>`}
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

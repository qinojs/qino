import { errMsg, html } from "@qino/qino";
import { grantUrl, token } from "@qino/qino/auth.oauth.grant";
import { instant, instants, occurrences, overlaps } from "@qino/qino/calendar";
import * as u2 from "@qino/qino/u2";

import { parse } from "./ics.ts";

import type { App, Ctx } from "@qino/qino";
import type { Period } from "@qino/qino/calendar";
import type { Node } from "@qino/qino/cms";
import type { Event } from "./ics.ts";

const NAME = "cms.cont.dashboard.calendar";
/** A calendar is fetched at most every two minutes. */
const TTL = 120_000;
const GOOGLE = "https://www.googleapis.com/calendar/v3/";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

const settingsSchema = {
  properties: {
    urls: {
      type: "string",
      description: "iCal addresses, comma-separated. They give access to the calendar: keep them private. Without, the calendars shown in Google Calendar of a connected Google account.",
    },
    account: { type: "string", description: "Which connected Google account, by its address; the first by default." },
    days: { type: "integer", minimum: 1, maximum: 60, default: 7, description: "How many days ahead, today included." },
    url: { type: "string", description: "Where the heading links to, e.g. the calendar's web view." },
    title: { type: "string", description: "Heading of the tile." },
  },
};

export type Item = { title: string; start: string; end: string; location?: string };

const fetched = new WeakMap<App, Map<string, { at: number; value: Promise<unknown> }>>();

/** What `load` gives, kept for a while; a failure or nothing is asked again on the next render. */
function cached<T>(app: App, key: string, load: () => Promise<T>): Promise<T> {
  const map = fetched.getOrInsertComputed(app, () => new Map());
  const now = Date.now(), hit = map.get(key);
  if (hit && now - hit.at < TTL) return hit.value as Promise<T>;
  for (const [k, v] of map) if (now - v.at >= TTL) map.delete(k);
  const value = load();
  value.then((v) => v ?? map.delete(key), () => map.delete(key));
  map.set(key, { at: now, value });
  return value;
}

const feed = (app: App, url: string) => cached(app, url, () =>
  fetch(url.replace(/^webcal:/, "https:"), { signal: AbortSignal.timeout(8000) })
    .then((res) => res.ok ? res.text() : Promise.reject(new Error(`${res.status}`))));

type GoogleTime = { date?: string; dateTime?: string };
type GoogleEvent = { summary?: string; location?: string; status?: string; start: GoogleTime; end: GoogleTime };

/** Events of the Google Calendar API, recurrences already expanded by Google. */
export const fromGoogle = (events: GoogleEvent[]): Item[] => events.filter((e) => e.status !== "cancelled")
  .map((e) => ({ title: e.summary ?? "", start: e.start.date ?? e.start.dateTime!, end: e.end.date ?? e.end.dateTime!, location: e.location }));

/** The events in `period` of the calendars shown in Google Calendar; undefined if no account is connected. */
async function google(app: App, usrId: number, account: string, period: Period): Promise<Item[] | undefined> {
  const bearer = await token(app, usrId, "google", [SCOPE], account || undefined);
  if (!bearer) return;
  const get = (path: string) => fetch(GOOGLE + path, { headers: { authorization: `Bearer ${bearer}` }, signal: AbortSignal.timeout(8000) })
    .then(async (res) => res.ok ? res.json() : Promise.reject(new Error(`google calendar: ${res.status} ${(await res.json().catch(() => ({}))).error?.message ?? ""}`)));
  const [min, max] = instants(period, period.timeZone);
  const q = new URLSearchParams({ timeMin: min.toString(), timeMax: max.toString(), singleEvents: "true", maxResults: "250" });
  const { items: calendars = [] } = await get("users/me/calendarList");
  const lists = await Promise.all(calendars.filter((c: { selected?: boolean }) => c.selected)
    .map((c: { id: string }) => get(`calendars/${encodeURIComponent(c.id)}/events?${q}`)));
  // Google matches all-day events in UTC: yesterday's would show today too
  return fromGoogle(lists.flatMap((l) => l.items ?? [])).filter((e) => overlaps(e, period, { timeZone: period.timeZone }));
}

const epoch = (value: string, zone: string) => instant(value, zone).epochMilliseconds;

/** The events in `period`, each recurrence expanded and moved or dropped where the calendar says so. */
export function between(events: Event[], period: Period): Item[] {
  const zone = period.timeZone, items: Item[] = [];
  const moved = new Set(events.filter((e) => e.recurrenceId).map((e) => `${e.uid}/${epoch(e.recurrenceId!, zone)}`));
  for (const e of events) {
    try {
      if (e.recurrenceId) {
        if (e.status !== "CANCELLED" && overlaps(e, period, { timeZone: zone })) items.push(e);
        continue;
      }
      if (e.status === "CANCELLED") continue;
      const timeZone = /\[(.+)\]$/.exec(e.start)?.[1] ?? zone;
      for (const o of occurrences({ ...e, timeZone }, period)) {
        if (!moved.has(`${e.uid}/${epoch(o.recurrenceId, zone)}`)) items.push({ ...e, start: o.start, end: o.end });
      }
    } catch (err) { console.warn(NAME, e.title, errMsg(err)); } // one odd event spoils not the rest
  }
  return items;
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  u2.assets(ctx, ["class/card/card.css"]);
  const title = String(node.settings.title() || "") || await t`Calendar`;
  const urls = String(node.settings.urls() ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  const url = String(node.settings.url() || (urls.length ? "" : "https://calendar.google.com/"));
  const head = html`<header class=-head>${url ? html`<a href="${url}" target=_blank rel=noopener>${title}</a>` : title}</header>`;
  // A private calendar: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone; // the machine's: this runs on the owner's computer
  const today = Temporal.Now.plainDateISO(zone);
  const period = { start: today.toString(), end: today.add({ days: Number(node.settings.days() || 7) }).toString(), timeZone: zone };
  const unreachable = () => html.async`<article class=u2-card>${head}<p>${t`The calendar cannot be reached.`}</p></article>`;
  let items: Item[];
  if (urls.length) {
    const texts = await Promise.all(urls.map((url) => feed(node.app, url).catch((e) => void console.warn(NAME, errMsg(e)))));
    if (texts.every((text) => text === undefined)) return unreachable();
    items = between(texts.flatMap((text) => text ? parse(text, zone) : []), period);
  } else {
    const account = String(node.settings.account() || "");
    const found = await cached(node.app, `google/${ctx.userId}/${account}/${period.start}/${period.end}`, () => google(node.app, ctx.userId, account, period))
      .catch((e) => { console.warn(NAME, errMsg(e)); return null; });
    if (found === null) return unreachable();
    if (!found) {
      return html.async`<article class=u2-card>${head}<p>${t`Add the iCal address of a calendar in this tile's settings, or`}
        <a href="${grantUrl(ctx, "google", [SCOPE])}">${t`connect a Google account`}</a>.</p></article>`;
    }
    items = found;
  }
  items.sort((a, b) => epoch(a.start, zone) - epoch(b.start, zone));

  const clock = new Intl.DateTimeFormat(ctx.lang, { hour: "2-digit", minute: "2-digit", timeZone: zone });
  const dayName = new Intl.DateTimeFormat(ctx.lang, { weekday: "long", day: "numeric", month: "long", timeZone: zone });
  // running since before today: listed under today
  const dayOf = (start: string) => {
    const day = start.length === 10 ? start : instant(start).toZonedDateTimeISO(zone).toPlainDate().toString();
    return day < period.start ? period.start : day;
  };
  const label = (day: string) => {
    const diff = today.until(Temporal.PlainDate.from(day)).days;
    return diff === 0 ? t`Today` : diff === 1 ? t`Tomorrow` : dayName.format(new Date(`${day}T12:00:00`));
  };
  const rows = items.map((item, i) => {
    const day = dayOf(item.start), heading = day !== (i ? dayOf(items[i - 1].start) : "");
    const when = item.start.length === 10 ? t`All day` : clock.format(new Date(epoch(item.start, zone)));
    return html.async`${heading ? html.async`<li class=-day>${label(day)}</li>` : ""}<li>
      <span class=-time>${when}</span>
      <span class=-title>${item.title}${item.location ? html`<small>${item.location}</small>` : ""}</span>
    </li>`;
  });
  return html.async`<article class=u2-card>
    ${head}
    <div class=-body>
      ${rows.length ? html.async`<ul>${rows}</ul>` : html.async`<p>${t`Nothing planned.`}</p>`}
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

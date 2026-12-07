import { html } from "@qino/qino";
import { instant, occurrences, overlaps } from "@qino/qino/calendar";
import * as u2 from "@qino/qino/u2";

import { parse } from "./ics.ts";

import type { App, Ctx } from "@qino/qino";
import type { Period } from "@qino/qino/calendar";
import type { Node } from "@qino/qino/cms";
import type { Event } from "./ics.ts";

const NAME = "cms.cont.dashboard.calendar";
/** A calendar is fetched at most every two minutes. */
const TTL = 120_000;

const settingsSchema = {
  properties: {
    urls: {
      type: "string",
      description: "iCal addresses, comma-separated; for Google Calendar its secret address in iCal format. They give access to the calendar: keep them private.",
    },
    days: { type: "integer", minimum: 1, maximum: 60, default: 7, description: "How many days ahead, today included." },
    title: { type: "string", description: "Heading of the tile." },
  },
};

export type Item = { title: string; start: string; end: string; location?: string };

const feeds = new WeakMap<App, Map<string, { at: number; text: Promise<string> }>>();

function feed(app: App, url: string): Promise<string> {
  let map = feeds.get(app);
  if (!map) feeds.set(app, map = new Map());
  const hit = map.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.text;
  const text = fetch(url.replace(/^webcal:/, "https:"), { signal: AbortSignal.timeout(8000) })
    .then((res) => res.ok ? res.text() : Promise.reject(new Error(`${res.status}`)));
  text.catch(() => map.delete(url)); // try again on the next render
  map.set(url, { at: Date.now(), text });
  return text;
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
    } catch (err) { console.warn(NAME, e.title, (err as Error).message); } // one odd event spoils not the rest
  }
  return items.sort((a, b) => epoch(a.start, zone) - epoch(b.start, zone));
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(NAME);
  u2.assets(ctx, ["class/card/card.css"]);
  const title = String(node.settings.title() || "") || await t`Calendar`;
  const head = html`<header class=-head>${title}</header>`;
  // A private calendar: not for every visitor.
  if (!ctx.user?.superuser) return html.async`<article class=u2-card>${head}<p>${t`Only for administrators.`}</p></article>`;
  ctx.res.headers.set("Cache-Control", "private, no-store");
  const urls = String(node.settings.urls() ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  if (!urls.length) return html.async`<article class=u2-card>${head}<p>${t`Add the iCal address of a calendar in this tile's settings.`}</p></article>`;

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone; // the machine's: this runs on the owner's computer
  const today = Temporal.Now.plainDateISO(zone);
  const period = { start: today.toString(), end: today.add({ days: Number(node.settings.days() || 7) }).toString(), timeZone: zone };
  const texts = await Promise.all(urls.map((url) => feed(node.app, url).catch((e) => void console.warn(NAME, e.message))));
  const items = between(texts.flatMap((text) => text ? parse(text, zone) : []), period);

  const clock = new Intl.DateTimeFormat(ctx.lang, { hour: "2-digit", minute: "2-digit", timeZone: zone });
  const dayName = new Intl.DateTimeFormat(ctx.lang, { weekday: "long", day: "numeric", month: "long", timeZone: zone });
  const dayOf = (start: string) => start.length === 10 ? start : instant(start).toZonedDateTimeISO(zone).toPlainDate().toString();
  const label = (day: string) => {
    const diff = today.until(Temporal.PlainDate.from(day)).days;
    return diff <= 0 ? t`Today` : diff === 1 ? t`Tomorrow` : dayName.format(new Date(`${day}T12:00:00`));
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

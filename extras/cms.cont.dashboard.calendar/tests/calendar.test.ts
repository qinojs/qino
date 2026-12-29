import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { parse, time } from "../ics.ts";
import { between, cms, fromGoogle } from "../plugin.ts";

const ICS = [
  "BEGIN:VCALENDAR",
  "BEGIN:VEVENT", "UID:a", "SUMMARY:Team\\, weekly", "DTSTART;TZID=Europe/Zurich:20261201T090000", "DTEND;TZID=Europe/Zurich:20261201T100000",
  "RRULE:FREQ=WEEKLY", "EXDATE;TZID=Europe/Zurich:20261215T090000", "END:VEVENT",
  "BEGIN:VEVENT", "UID:a", "SUMMARY:Team (moved)", "RECURRENCE-ID;TZID=Europe/Zurich:20261208T090000",
  "DTSTART;TZID=Europe/Zurich:20261208T140000", "DTEND;TZID=Europe/Zurich:20261208T150000", "END:VEVENT",
  "BEGIN:VEVENT", "UID:b", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20261209", "DTEND;VALUE=DATE:20261210",
  "LOCATION:Wolf", " halden", "END:VEVENT",
  "BEGIN:VEVENT", "UID:c", "SUMMARY:Call", "DTSTART:20261210T080000Z", "DTEND:20261210T083000Z", "STATUS:CANCELLED", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

test("time reads dates, UTC and zoned times", () => {
  assertEquals(time("20261207", {}, "Europe/Zurich"), "2026-12-07");
  assertEquals(time("20261207T100000Z", {}, "Europe/Zurich"), "2026-12-07T10:00:00Z");
  assertEquals(time("20261207T100000", { TZID: "America/New_York" }, "Europe/Zurich"), "2026-12-07T10:00:00[America/New_York]");
  assertEquals(time("20261207T100000", {}, "Europe/Zurich"), "2026-12-07T10:00:00[Europe/Zurich]");
});

test("parse unfolds lines and unescapes text", () => {
  const events = parse(ICS, "Europe/Zurich");
  assertEquals(events.length, 4);
  assertEquals(events[0].title, "Team, weekly");
  assertEquals(events[2].location, "Wolfhalden");
});

test("parse unescapes in one pass: an escaped backslash before n stays", () => {
  const ics = ["BEGIN:VEVENT", "SUMMARY:C:\\\\new\\nline\\;x", "DTSTART:20261210T080000Z", "END:VEVENT"].join("\r\n");
  assertEquals(parse(ics, "UTC")[0].title, "C:\\new\nline;x");
});

test("parse skips a malformed VEVENT without dropping the rest of the calendar", () => {
  const ics = [
    "BEGIN:VCALENDAR",
    "BEGIN:VEVENT", "UID:bad", "SUMMARY:Broken", "DTSTART:not-a-date", "END:VEVENT",
    "BEGIN:VEVENT", "UID:ok", "SUMMARY:Valid", "DTSTART:20261210T080000Z", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  assertEquals(parse(ics, "UTC").map((e) => e.title), ["Valid"]);
});

test("between expands recurrences, applies moves and exceptions, drops cancelled", () => {
  const items = between(parse(ICS, "Europe/Zurich"), { start: "2026-12-07", end: "2026-12-21", timeZone: "Europe/Zurich" });
  assertEquals(items.map((i) => i.title), ["Team (moved)", "Holiday"]);
  assertEquals(items[0].start, "2026-12-08T14:00:00[Europe/Zurich]");
});

test("fromGoogle reads dates and offset times, drops cancelled", () => {
  const items = fromGoogle([
    { summary: "Day", start: { date: "2026-12-09" }, end: { date: "2026-12-10" } },
    { summary: "Call", location: "Zoom", start: { dateTime: "2026-12-10T09:00:00+01:00" }, end: { dateTime: "2026-12-10T09:30:00+01:00" } },
    { status: "cancelled", start: {}, end: {} },
  ]);
  assertEquals(items.map((i) => [i.title, i.start, i.location]), [["Day", "2026-12-09", undefined], ["Call", "2026-12-10T09:00:00+01:00", "Zoom"]]);
});

test("the heading links to Google Calendar, unless iCal addresses or an own url are set", async () => {
  const render = async (settings: Record<string, unknown>) => {
    const ctx = { lang: "en", userId: 1, user: null, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
    const app = { t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
    const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => settings[key] }) };
    return String(await cms.node.render(node as never, { ctx } as never));
  };
  assertStringIncludes(await render({}), `<a href="https://calendar.google.com/"`);
  assertEquals((await render({ urls: "https://x/a.ics" })).includes("<a "), false);
  assertStringIncludes(await render({ urls: "https://x/a.ics", url: "https://x/" }), `<a href="https://x/"`);
});

test("a feed out of reach is said so, what runs since yesterday is listed under today", async () => {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone, today = Temporal.Now.plainDateISO(zone);
  const day = (n: number) => today.add({ days: n }).toString().replaceAll("-", "");
  const ics = ["BEGIN:VCALENDAR", ...[-1, 0].flatMap((n) => ["BEGIN:VEVENT", `UID:${n}`, "SUMMARY:Trip", `DTSTART;VALUE=DATE:${day(n)}`, `DTEND;VALUE=DATE:${day(2)}`, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  const render = async (urls: string) => {
    const ctx = { lang: "en", userId: 1, user: { superuser: true }, res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
    const app = { t: { in: () => (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((a, b, i) => a + b + (v[i] ?? ""), "") } };
    const node = { app, settings: new Proxy({}, { get: (_, key: string) => () => key === "urls" ? urls : undefined }) };
    return String(await cms.node.render(node as never, { ctx } as never));
  };
  const { fetch } = globalThis;
  try {
    globalThis.fetch = (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch;
    assertStringIncludes(await render("https://x/a.ics"), "cannot be reached");
    globalThis.fetch = (() => Promise.resolve(new Response(ics))) as unknown as typeof fetch;
    assertEquals((await render("https://x/a.ics")).split("Today").length, 2);
  } finally { globalThis.fetch = fetch; }
});

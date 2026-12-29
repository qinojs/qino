/** The VEVENTs of an iCalendar object (RFC 5545), with what a calendar view needs. Times become
 *  what `@qino/qino/calendar` reads: dates as YYYY-MM-DD, UTC as ISO, local times with their zone
 *  annotated; floating times take `zone`. */
export type Event = {
  uid: string; title: string; start: string; end: string; location?: string; status?: string;
  rrule?: string; exdate?: string[]; recurrenceId?: string;
};

export function parse(text: string, zone: string): Event[] {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/); // unfold
  const events: Event[] = [];
  let props: [string, Record<string, string>, string][] | undefined;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") props = [];
    else if (line === "END:VEVENT" && props) {
      try {
        const event = toEvent(props, zone);
        if (event) events.push(event);
      } catch { /* one malformed event spoils not the rest */ }
      props = undefined;
    } else if (props) {
      const m = /^([A-Z-]+)((?:;[^:;]+)*):(.*)$/.exec(line);
      if (m) props.push([m[1], Object.fromEntries(m[2].split(";").slice(1).map((p) => p.split("=") as [string, string])), m[3]]);
    }
  }
  return events;
}

// one pass: "\\n" is an escaped backslash and an "n", not a line break
const unescape = (v: string) => v.replace(/\\([\\;,n])/gi, (_, c) => c === "n" || c === "N" ? "\n" : c);

/** 20261207 → 2026-12-07; 20261207T100000Z → ISO; 20261207T100000 with TZID → zoned. */
export function time(value: string, params: Record<string, string>, zone: string): string {
  const d = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z)?)?$/.exec(value.trim());
  if (!d) throw new RangeError(`ics: bad time ${value}`);
  const date = `${d[1]}-${d[2]}-${d[3]}`;
  if (!d[4]) return date;
  const local = `${date}T${d[4]}:${d[5]}:${d[6]}`;
  return d[7] ? `${local}Z` : `${local}[${params.TZID?.replace(/^"|"$/g, "") || zone}]`;
}

function toEvent(props: [string, Record<string, string>, string][], zone: string): Event | undefined {
  const one = (name: string) => props.find(([n]) => n === name);
  const dtstart = one("DTSTART");
  if (!dtstart) return;
  const start = time(dtstart[2], dtstart[1], zone);
  const dtend = one("DTEND");
  const end = dtend ? time(dtend[2], dtend[1], zone) : start.length === 10 ? nextDay(start) : start;
  const rid = one("RECURRENCE-ID"), loc = one("LOCATION");
  return {
    uid: one("UID")?.[2] ?? "",
    title: unescape(one("SUMMARY")?.[2] ?? ""),
    start, end,
    location: loc && unescape(loc[2]),
    status: one("STATUS")?.[2],
    rrule: one("RRULE")?.[2],
    exdate: props.filter(([n]) => n === "EXDATE").flatMap(([, p, v]) => v.split(",").map((x) => time(x, p, zone))),
    recurrenceId: rid && time(rid[2], rid[1], zone),
  };
}

const nextDay = (date: string) => Temporal.PlainDate.from(date).add({ days: 1 }).toString();

import { isDate, occurrences } from "@qino/qino/calendar";

/** Long enough for a rule repeating every ten years. */
const YEARS = 11;

/** Whether `rule` is an RRULE (RFC 5545) the calendar can expand, e.g. `FREQ=WEEKLY;BYDAY=MO`. */
export function valid(rule: string): boolean {
  if (!rule) return false;
  try {
    occurrences({ start: "2000-01-01", end: "2000-01-02", rrule: rule }, { start: "2000-01-01", end: "2000-01-02", timeZone: "UTC" });
    return true;
  } catch {
    return false;
  }
}

/**
 * The next due of a task repeating by `rule`, counted from its due, the first after both that due and `now`:
 * an overdue task doesn't come back in the past. A date stays a date; a timestamp needs its time zone
 * (`2026-12-24T09:00+01:00[Europe/Zurich]`). Without a due it counts from today. Undefined once the rule
 * ends, or for a due the calendar can't repeat.
 */
export function next(due: string, rule: string, now = Temporal.Now.zonedDateTimeISO()): string | undefined {
  try {
    if (!due || isDate(due)) {
      const today = now.toPlainDate(), start = due ? Temporal.PlainDate.from(due) : today;
      const after = (Temporal.PlainDate.compare(start, today) > 0 ? start : today).add({ days: 1 });
      const period = { start: after.toString(), end: after.add({ years: YEARS }).toString(), timeZone: "UTC" };
      return occurrences({ start: start.toString(), end: start.add({ days: 1 }).toString(), rrule: rule }, period)[0]?.start;
    }
    const zoned = Temporal.ZonedDateTime.from(due), from = Temporal.Instant.compare(zoned.toInstant(), now.toInstant()) > 0 ? zoned : now;
    const after = from.toInstant().add({ nanoseconds: 1 });
    const period = { start: after.toString(), end: after.toZonedDateTimeISO("UTC").add({ years: YEARS }).toInstant().toString(), timeZone: "UTC" };
    const found = occurrences({ start: due, end: due, rrule: rule }, period)[0]?.start;
    return found && Temporal.Instant.from(found).toZonedDateTimeISO(zoned.timeZoneId).toString();
  } catch {
    return;
  }
}

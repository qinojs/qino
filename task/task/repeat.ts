import { isDate, nextOccurrence, occurrences } from "@qino/qino/calendar";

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
 * ends; throws for a due the calendar can't repeat, so a failure never reads as the end of the series.
 */
export function next(due: string, rule: string, now = Temporal.Now.zonedDateTimeISO()): string | undefined {
  if (!due || isDate(due)) {
    const today = now.toPlainDate(), start = due ? Temporal.PlainDate.from(due) : today;
    const after = Temporal.PlainDate.compare(start, today) > 0 ? start : today;
    return nextOccurrence({ start: start.toString(), end: start.add({ days: 1 }).toString(), rrule: rule }, after.toString())?.start;
  }
  const zoned = Temporal.ZonedDateTime.from(due);
  const after = Temporal.ZonedDateTime.compare(zoned, now) > 0 ? zoned : now;
  const found = nextOccurrence({ start: due, end: due, rrule: rule }, after.toString());
  return found && Temporal.Instant.from(found.start).toZonedDateTimeISO(zoned.timeZoneId).toString();
}

/**
 * `rule` for a series moved on from `due` to `to`: a COUNT less the times before `to`, those skipped included,
 * so the series still ends where it began to. Without a due it counts from today, as `next()` does.
 */
export function remaining(due: string, rule: string, to: string, now = Temporal.Now.zonedDateTimeISO()): string {
  const count = /(^|;)COUNT=(\d+)/i.exec(rule);
  if (!count) return rule;
  const start = due || now.toPlainDate().toString(), end = isDate(start) ? Temporal.PlainDate.from(start).add({ days: 1 }).toString() : start;
  const used = occurrences({ start, end, rrule: rule }, { start, end: to, timeZone: "UTC" }).length;
  return rule.replace(count[0], `${count[1]}COUNT=${+count[2] - used}`);
}

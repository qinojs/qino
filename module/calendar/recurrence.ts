import { RRuleTemporal } from "rrule-temporal";

import { instant, isDate, overlaps, validateRange } from "./mod.ts";

import type { Period, Range } from "./mod.ts";

export type Schedule = Range & { rrule?: string; timeZone?: string; rdate?: string[]; exdate?: string[] };

const repeats = (schedule: Schedule) => schedule.rrule || schedule.rdate?.length || schedule.exdate?.length;

function recurrence(schedule: Schedule) {
  validateRange(schedule);
  const allDay = isDate(schedule.start);
  const zone = allDay ? "UTC" : schedule.timeZone ?? (schedule.start.includes("[") ? Temporal.ZonedDateTime.from(schedule.start).timeZoneId : undefined);
  if (!zone) throw new RangeError("calendar: recurring timed entries require a time zone");
  const zoned = (value: string) => {
    if (allDay !== isDate(value)) throw new RangeError("calendar: recurrence dates must match the start's date type");
    return instant(value, zone).toZonedDateTimeISO(zone);
  };
  const start = zoned(schedule.start), end = zoned(schedule.end);
  const days = allDay ? start.toPlainDate().until(end.toPlainDate()).days : 0;
  const duration = end.epochNanoseconds - start.epochNanoseconds;
  const rule = new RRuleTemporal({
    rruleString: allDay ? `DTSTART;VALUE=DATE:${schedule.start.replaceAll("-", "")}\nRRULE:${(schedule.rrule || "FREQ=DAILY;COUNT=1").replace(/^RRULE:/, "")}` : schedule.rrule || "FREQ=DAILY;COUNT=1",
    dtstart: allDay ? undefined : start, temporal: Temporal, strict: true, includeDtstart: true,
    rDate: schedule.rdate?.map(zoned), exDate: schedule.exdate?.map(zoned),
    maxIterations: 10_000, maxCandidateEvaluations: 10_000,
  });
  const occurrence = (date: Temporal.ZonedDateTime) => {
    const first = allDay ? date.toPlainDate().toString() : date.toInstant().toString({ fractionalSecondDigits: 9 });
    const last = allDay ? date.toPlainDate().add({ days }).toString()
      : Temporal.Instant.fromEpochNanoseconds(date.epochNanoseconds + duration).toString({ fractionalSecondDigits: 9 });
    return { start: first, end: last, recurrenceId: first };
  };
  return { rule, occurrence, allDay, zone, days, duration, zoned };
}

/** First occurrence starting strictly after the given date or timestamp. */
export function nextOccurrence(schedule: Schedule, after: string): (Range & { recurrenceId: string }) | undefined {
  if (!repeats(schedule)) {
    validateRange(schedule);
    if (isDate(after) !== isDate(schedule.start)) throw new RangeError("calendar: recurrence dates must match the start's date type");
    if (Temporal.Instant.compare(instant(schedule.start, "UTC"), instant(after, "UTC")) > 0)
      return { start: schedule.start, end: schedule.end, recurrenceId: schedule.start };
    return;
  }
  const { rule, occurrence, allDay, zoned } = recurrence(schedule);
  const from = zoned(after);
  const date = allDay ? rule.next(from.add({ days: 1 }), true) : rule.next(from);
  return date ? occurrence(date) : undefined;
}

/** Expand only occurrences overlapping the period. Timed DTEND preserves exact duration (RFC 5545). */
export function occurrences(schedule: Schedule, period: Period): (Range & { recurrenceId: string })[] {
  if (!repeats(schedule))
    return overlaps(schedule, period, { timeZone: period.timeZone }) ? [{ start: schedule.start, end: schedule.end, recurrenceId: schedule.start }] : [];
  const { rule, occurrence, allDay, zone, days, duration } = recurrence(schedule);
  validateRange(period);
  const from = instant(period.start, period.timeZone), until = instant(period.end, period.timeZone);
  // Civil dates can occupy 25 hours in the viewer's zone; widen before the final overlap check.
  const lookback = allDay ? BigInt(days + 2) * 86_400_000_000_000n : duration;
  const lower = Temporal.Instant.fromEpochNanoseconds(from.epochNanoseconds - lookback).toZonedDateTimeISO(zone);
  const upper = allDay ? until.toZonedDateTimeISO(zone).add({ days: 2 }) : until.toZonedDateTimeISO(zone);
  return rule.between(lower, upper, true).map(occurrence).filter((item) => overlaps(item, period, { timeZone: period.timeZone }));
}

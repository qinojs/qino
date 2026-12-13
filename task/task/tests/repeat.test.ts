import { test } from "node:test";
import { assertEquals, assertThrows } from "@qino/qino/tests";

import { next, remaining, valid } from "../repeat.ts";

const now = Temporal.ZonedDateTime.from("2026-12-07T10:00+01:00[Europe/Zurich]");

test("next: the first time after both the due and now", () => {
  assertEquals(next("2026-12-07T09:00+01:00[Europe/Zurich]", "FREQ=HOURLY", now), "2026-12-07T11:00:00+01:00[Europe/Zurich]");
  assertEquals(next("2026-12-24", "FREQ=YEARLY;INTERVAL=20", now), "2046-12-24");
  assertEquals(next("2026-12-24", "FREQ=YEARLY", now), "2027-12-24");
  assertEquals(next("2026-11-30", "FREQ=WEEKLY", now), "2026-12-14"); // overdue: not back in the past
  assertEquals(next("2026-12-07", "FREQ=DAILY", now), "2026-12-08");
  assertEquals(next("2026-01-31", "FREQ=MONTHLY;BYMONTHDAY=-1", now), "2026-12-31");
  assertEquals(next("", "FREQ=WEEKLY", now), "2026-12-14"); // no due: from today
  assertEquals(next("2026-12-07T09:00:00+01:00[Europe/Zurich]", "FREQ=DAILY", now), "2026-12-08T09:00:00+01:00[Europe/Zurich]");
});

test("next: none once the rule ends; a due it can't repeat throws", () => {
  assertEquals(next("2026-12-01", "FREQ=DAILY;COUNT=3", now), undefined);
  assertThrows(() => next("2026-12-07T09:00:00+01:00", "FREQ=DAILY", now)); // no time zone
  assertThrows(() => next("tomorrow", "FREQ=DAILY", now));
  assertEquals([valid("FREQ=WEEKLY;BYDAY=MO"), valid("FREQ=SOMETIMES"), valid("")], [true, false, false]);
});

test("remaining: a count less the times used, those skipped included", () => {
  assertEquals(remaining("2027-01-31", "FREQ=DAILY;COUNT=2", "2027-02-01"), "FREQ=DAILY;COUNT=1");
  assertEquals(remaining("2026-11-30", "FREQ=WEEKLY;COUNT=5", "2026-12-14"), "FREQ=WEEKLY;COUNT=3"); // overdue
  assertEquals(remaining("2026-12-07T09:00:00+01:00[Europe/Zurich]", "COUNT=4;FREQ=HOURLY", "2026-12-07T11:00:00+01:00[Europe/Zurich]"), "COUNT=2;FREQ=HOURLY");
  assertEquals(remaining("", "FREQ=WEEKLY;COUNT=3", "2026-12-14", now), "FREQ=WEEKLY;COUNT=2"); // no due: from today
  assertEquals(remaining("2026-12-24", "FREQ=YEARLY", "2027-12-24"), "FREQ=YEARLY");
});

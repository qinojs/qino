import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { format } from "../plugin.ts";

test("format renders localized time and date with optional seconds and time zone", () => {
  const date = new Date("2026-12-10T09:15:04Z");
  assertEquals(format(date, "de-CH", { timeZone: "Europe/Zurich" }), {
    tz: "Europe/Zurich",
    time: "10:15",
    date: "Donnerstag, 10. Dezember 2026",
  });
  assertEquals(format(date, "de-CH", { seconds: true, timeZone: "UTC" }).time, "09:15:04");
});

test("format ignores invalid time zones instead of throwing", () => {
  const res = format(new Date("2026-12-10T09:15:04Z"), "en-US", { timeZone: "Not/A_Zone" });
  assertEquals(res.tz, undefined);
  assertEquals(typeof res.time, "string");
  assertEquals(res.date.includes("2026"), true);
});

import { after, test } from "node:test";
import { assertEquals } from "./deps.ts";
import { defaultProcesses, limited, limitedLong, limitedShort, setMaxProcesses } from "../lib/transform/limit.ts";

after(() => setMaxProcesses(defaultProcesses));

test("limited: never runs more than the cap at once, and runs everything", async () => {
  setMaxProcesses(2);
  let now = 0, peak = 0, done = 0;
  await Promise.all([...Array(10)].map(() =>
    limited(async () => {
      peak = Math.max(peak, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      done++;
    })
  ));
  assertEquals(peak, 2);
  assertEquals(done, 10);
});

test("limited: a failing job releases its slot", async () => {
  setMaxProcesses(1);
  await limited(() => Promise.reject(new Error("boom"))).catch(() => {});
  assertEquals(await limited(() => Promise.resolve("free")), "free");
});

test("limited: short jobs do not wait behind conversions", async () => {
  setMaxProcesses(1);
  const { promise, resolve } = Promise.withResolvers<void>();
  const conversion = limited(() => promise);
  assertEquals(await limitedShort(() => Promise.resolve("read")), "read");
  resolve();
  await conversion;
});

test("limited: pictures do not wait for a long video", async () => {
  setMaxProcesses(1);
  const { promise, resolve } = Promise.withResolvers<void>();
  const video = limitedLong(() => promise);
  assertEquals(await limited(() => Promise.resolve("picture")), "picture");
  resolve();
  await video;
});

import { test } from "node:test";

import { assertEquals, assertRejects, Emitter } from "./deps.ts";

test("fire runs synchronous listeners immediately and resumes in order after each promise", async () => {
  const bus = new Emitter<{ ping: number[] }>();
  const calls: number[] = [];
  bus.on("ping", (data) => { data.push(1); });
  bus.on("ping", async (data) => { await Promise.resolve(); data.push(2); });
  bus.on("ping", (data) => { data.push(3); });
  bus.on("ping", async (data) => { await Promise.resolve(); data.push(4); });
  bus.on("ping", (data) => { data.push(5); });

  const result = bus.fire("ping", calls);
  assertEquals(calls, [1]);
  assertEquals(await result, [1, 2, 3, 4, 5]);
});

test("fire stops on the first error unless onError handles it for this call", async () => {
  const bus = new Emitter<{ ping: string[] }>();
  const calls: string[] = [];
  bus.on("ping", () => { throw new Error("first"); });
  bus.on("ping", () => Promise.reject(new Error("second")));
  bus.on("ping", (data) => { data.push("last"); });

  await bus.fire("ping", calls, { onError: (error) => { calls.push(String(error)); } });
  assertEquals(calls, ["Error: first", "Error: second", "last"]);
  calls.length = 0;
  const result = bus.fire("ping", calls); // even a synchronous throw must return a rejected promise
  await assertRejects(() => result, Error, "first");
  assertEquals(calls, []);
});

test("a listener removed during a fire does not make the next one skipped", async () => {
  const bus = new Emitter<{ ping: string[] }>(), stop = new AbortController();
  bus.on("ping", (data) => { data.push("first"); stop.abort(); }, { signal: stop.signal });
  bus.on("ping", (data) => { data.push("second"); });
  assertEquals(await bus.fire("ping", []), ["first", "second"]);
  assertEquals(await bus.fire("ping", []), ["second"]);
});

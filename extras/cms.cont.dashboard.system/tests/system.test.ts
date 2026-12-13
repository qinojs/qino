import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertEquals } from "@qino/qino/tests";

import { level, stats, tempLevel } from "../plugin.ts";
import { parseMeminfo, readTemps } from "../read.ts";

import type { SystemStats } from "../read.ts";

/** A temporary folder, removed after `fn`. */
async function inTmp(fn: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "system-"));
  try { await fn(dir); } finally { await rm(dir, { recursive: true }); }
}

test("parseMeminfo: computes used RAM from MemAvailable and Swap from SwapFree", () => {
  const mem = parseMeminfo([
    "MemTotal:       16000000 kB",
    "MemFree:         2000000 kB",
    "MemAvailable:    6000000 kB",
    "SwapTotal:       8000000 kB",
    "SwapFree:        5000000 kB",
  ].join("\n"));
  assertEquals(mem, {
    total: 16_000_000 * 1024,
    used: 10_000_000 * 1024,
    swapTotal: 8_000_000 * 1024,
    swapUsed: 3_000_000 * 1024,
  });
});

test("readTemps: reads hwmon sensors, drops duplicate acpitz when k10temp exists, ignores bogus crit", () => inTmp(async (dir) => {
  const hw = join(dir, "hwmon");
  await mkdir(join(hw, "hwmon0"), { recursive: true });
  await mkdir(join(hw, "hwmon1"), { recursive: true });
  await mkdir(join(hw, "hwmon2"), { recursive: true });
  await mkdir(join(hw, "hwmon3"), { recursive: true });

  await writeFile(join(hw, "hwmon0/name"), "acpitz\n");
  await writeFile(join(hw, "hwmon0/temp1_input"), "99000\n");

  await writeFile(join(hw, "hwmon1/name"), "k10temp\n");
  await writeFile(join(hw, "hwmon1/temp1_input"), "91400\n");

  await writeFile(join(hw, "hwmon2/name"), "amdgpu\n");
  await writeFile(join(hw, "hwmon2/temp1_input"), "75000\n");

  await writeFile(join(hw, "hwmon3/name"), "nvme\n");
  await writeFile(join(hw, "hwmon3/temp1_input"), "56900\n");
  await writeFile(join(hw, "hwmon3/temp1_crit"), "89850\n");
  await writeFile(join(hw, "hwmon3/temp2_input"), "56900\n");
  await writeFile(join(hw, "hwmon3/temp2_crit"), "65261850\n");

  const temps = await readTemps(hw, join(dir, "missing"));
  assertEquals(temps, [
    { label: "CPU", kind: "cpu", value: 91.4, crit: undefined },
    { label: "GPU", kind: "gpu", value: 75, crit: undefined },
    { label: "SSD", kind: "ssd", value: 56.9, crit: 89.85 },
  ]);
}));

test("readTemps: falls back to acpitz or thermal_zone when no dedicated CPU sensor exists", () => inTmp(async (dir) => {
  const th = join(dir, "thermal");
  await mkdir(join(th, "thermal_zone0"), { recursive: true });
  await writeFile(join(th, "thermal_zone0/type"), "acpitz\n");
  await writeFile(join(th, "thermal_zone0/temp"), "64000\n");
  assertEquals(await readTemps(join(dir, "missing"), th), [
    { label: "CPU", kind: "cpu", value: 64 },
  ]);
}));

test("level & tempLevel: classify thresholds cleanly", () => {
  assertEquals([level(10, 50, 85), level(50, 50, 85), level(85, 50, 85)], ["-low", "-mid", "-high"]);
  assertEquals(tempLevel({ label: "CPU", kind: "cpu", value: 69 }), "-low");
  assertEquals(tempLevel({ label: "CPU", kind: "cpu", value: 75 }), "-mid");
  assertEquals(tempLevel({ label: "CPU", kind: "cpu", value: 90 }), "-high");
  assertEquals(tempLevel({ label: "SSD", kind: "ssd", value: 56 }), "-mid");
  assertEquals(tempLevel({ label: "SSD", kind: "ssd", value: 71 }), "-high");
});

test("stats: caches per app within TTL", async () => {
  const app = {} as never;
  let calls = 0;
  const fake = async () => (calls++, {} as SystemStats); // stub: the real reader needs --allow-sys in Deno
  await stats(app, fake);
  await stats(app, fake);
  assertEquals(calls, 1);
});

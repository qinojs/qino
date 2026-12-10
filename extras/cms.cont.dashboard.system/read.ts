import { readdir, readFile, statfs } from "node:fs/promises";
import { cpus, freemem, loadavg, totalmem, uptime } from "node:os";
import { join } from "node:path";

export type Temp = { label: string; kind: "cpu" | "gpu" | "ssd" | "other"; value: number; crit?: number };
export type Mem = { total: number; used: number; swapTotal: number; swapUsed: number };
export type Disk = { total: number; used: number };
export type SystemStats = {
  at: number;
  uptime: number;
  load: [number, number, number];
  cores: number;
  mem: Mem;
  disk?: Disk;
  temps: Temp[];
};

const CPU_DRIVERS = new Set(["k10temp", "coretemp", "zenpower", "cpu_thermal", "x86_pkg_temp"]);
const GPU_DRIVERS = new Set(["amdgpu", "nouveau", "radeon", "i915", "xe"]);
const SSD_DRIVERS = new Set(["nvme", "drivetemp"]);

const text = (path: string) => readFile(path, "utf8").then((s) => s.trim()).catch(() => undefined);

/** Parse Linux `/proc/meminfo` (in bytes), falling back to `node:os`. */
export function parseMeminfo(src?: string): Mem {
  if (!src) {
    const total = totalmem();
    return { total, used: total - freemem(), swapTotal: 0, swapUsed: 0 };
  }
  const map: Record<string, number> = {};
  for (const line of src.split("\n")) {
    const m = /^(\w+):\s+(\d+)/.exec(line);
    if (m) map[m[1]] = Number(m[2]) * 1024;
  }
  const total = map.MemTotal || totalmem();
  const avail = map.MemAvailable ?? map.MemFree ?? freemem();
  const swapTotal = map.SwapTotal ?? 0;
  const swapUsed = Math.max(0, swapTotal - (map.SwapFree ?? swapTotal));
  return { total, used: Math.max(0, total - avail), swapTotal, swapUsed };
}

/** Read plausible temperatures from Linux hwmon (falling back to thermal_zone). */
export async function readTemps(hwmonDir = "/sys/class/hwmon", thermalDir = "/sys/class/thermal"): Promise<Temp[]> {
  const dirs = await readdir(hwmonDir).catch(() => [] as string[]);
  const found: Temp[] = [];
  const acpi: Temp[] = [];

  for (const name of dirs.sort()) {
    const dir = join(hwmonDir, name);
    const driver = await text(join(dir, "name"));
    if (!driver) continue;
    const files = await readdir(dir).catch(() => [] as string[]);
    const inputs = files.filter((f) => /^temp\d+_input$/.test(f)).sort();
    if (!inputs.length) continue;

    // Pick the first valid reading per device so multi-core sensors stay compact.
    for (const file of inputs) {
      const raw = Number(await text(join(dir, file)));
      if (!Number.isFinite(raw) || raw <= 0 || raw > 150_000) continue;
      const base = file.replace(/_input$/, "");
      const critRaw = Number(await text(join(dir, `${base}_crit`)));
      const crit = Number.isFinite(critRaw) && critRaw >= 50_000 && critRaw <= 130_000 ? critRaw / 1000 : undefined;
      const value = raw / 1000;
      if (driver === "acpitz") acpi.push({ label: "CPU", kind: "cpu", value, crit });
      else if (CPU_DRIVERS.has(driver)) found.push({ label: "CPU", kind: "cpu", value, crit });
      else if (GPU_DRIVERS.has(driver)) found.push({ label: "GPU", kind: "gpu", value, crit });
      else if (SSD_DRIVERS.has(driver)) found.push({ label: "SSD", kind: "ssd", value, crit });
      else {
        const lbl = await text(join(dir, `${base}_label`));
        found.push({ label: lbl || driver, kind: "other", value, crit });
      }
      break;
    }
  }

  if (!found.some((t) => t.kind === "cpu") && acpi.length) found.unshift(acpi[0]);
  if (found.length) return found;

  // Fallback for systems without hwmon entries.
  const zones = (await readdir(thermalDir).catch(() => [] as string[])).filter((z) => z.startsWith("thermal_zone")).sort();
  for (const z of zones) {
    const raw = Number(await text(join(thermalDir, z, "temp")));
    if (!Number.isFinite(raw) || raw <= 0 || raw > 150_000) continue;
    const type = await text(join(thermalDir, z, "type"));
    found.push({ label: type && type !== "acpitz" ? type : "CPU", kind: "cpu", value: raw / 1000 });
    break;
  }
  return found;
}

/** Read root filesystem capacity in bytes. */
async function readDisk(path = "/"): Promise<Disk | undefined> {
  const s = await statfs(path).catch(() => undefined);
  if (!s || !s.blocks) return;
  const total = s.blocks * s.bsize;
  const avail = s.bavail * s.bsize;
  return { total, used: Math.max(0, total - avail) };
}

/** Snapshot of host temperatures, memory, swap, load and disk. */
export async function readSystem(opts: { meminfo?: string; hwmon?: string; thermal?: string; disk?: string } = {}): Promise<SystemStats> {
  const [memRaw, temps, disk] = await Promise.all([
    readFile(opts.meminfo ?? "/proc/meminfo", "utf8").catch(() => undefined),
    readTemps(opts.hwmon, opts.thermal),
    readDisk(opts.disk),
  ]);
  const [l1, l5, l15] = loadavg();
  return {
    at: Date.now(),
    uptime: uptime(),
    load: [l1, l5, l15],
    cores: Math.max(1, cpus().length),
    mem: parseMeminfo(memRaw),
    disk,
    temps,
  };
}

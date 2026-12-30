import { totalmem } from "node:os";
import process from "node:process";

/** Limits concurrent external processes — for memory, not CPU: parallel decoders peak together and
 *  the OS would kill them. Excess work is queued, never rejected. */
function limiter() {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    while (running >= maxProcesses) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try { return await run(); } finally { running--; waiting.shift()?.(); }
  };
}

/** What this service may use: the limit of its container or unit, else the machine. */
const memory = Math.min(process.constrainedMemory?.() || Infinity, totalmem());

/** One large photo takes about 500 MB, next to the app itself. */
export const defaultProcesses = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, Math.floor(memory / 1024 ** 3)));

let maxProcesses = defaultProcesses;

/** The cap of each queue. */
export function setMaxProcesses(n: number): void { maxProcesses = Math.max(1, n); }

export const limited = limiter();

/** An own queue for short jobs a page waits for while it renders: they do not line up behind conversions. */
export const limitedShort = limiter();

/** An own queue for sound, video and OCR: they may take minutes, pictures do not wait for them. */
export const limitedLong = limiter();

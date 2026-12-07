/** One limit: how much of it is used (0–100), how long it lasts and when it starts again (ms;
 *  NaN if unknown) and, where a tool has several, the group of models it belongs to. */
export type Window = { label: string; used: number; length: number; resets: number; group?: string };
export type Limits = { plan?: string; windows: Window[]; at: number };

/** 300 → "5 h", 10080 → "7 d". */
export const span = (min: number): string =>
  min % 1440 === 0 ? `${min / 1440} d` : min % 60 === 0 ? `${min / 60} h` : `${Math.round(min)} min`;

/** A window of `minutes`, labelled by its length; `suffix` names what it covers. */
export const win = (minutes: number, used: number, resets: number, suffix = ""): Window =>
  ({ label: span(minutes) + (suffix && ` ${suffix}`), used, length: minutes * 60_000, resets });

/** Thin wrapper around librsvg's rsvg-convert */
import { probe, runCommand } from "./tryCommand.ts";

export const available = probe('rsvg-convert', ['--version']);

/** Renders an SVG to PNG at exactly `w`x`h` pixels. */
export function run(input: string, output: string, w: number, h: number, signal?: AbortSignal): Promise<void> {
  return runCommand('rsvg-convert', ['-w', String(w), '-h', String(h), '-o', output, input], signal);
}

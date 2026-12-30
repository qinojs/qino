/** Thin wrapper around svgo */
import { sys } from "../sys.ts";
import { probe } from "./tryCommand.ts";
import { limitedShort } from "./limit.ts";

export const available = probe('svgo', ['--version']);

/** Minifies an SVG; `precision` = digits kept in path coordinates. */
export async function run(input: string, output: string, precision: number, signal?: AbortSignal): Promise<boolean> {
  const { code } = await limitedShort(() => sys.command('svgo', {
    args: ['-q', '-i', input, '-o', output, '-p', String(precision), '--multipass'],
    signal,
  }));
  return code === 0;
}

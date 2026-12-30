/** Thin wrapper around scour – svgo without a Node runtime */
import { sys } from "../sys.ts";
import { probe } from "./tryCommand.ts";
import { limitedShort } from "./limit.ts";

export const available = probe('scour', ['--version']);

/** Minifies an SVG; `precision` = digits kept in path coordinates. */
export async function run(input: string, output: string, precision: number, signal?: AbortSignal): Promise<boolean> {
  const { code } = await limitedShort(() => sys.command('scour', {
    args: ['-i', input, '-o', output, `--set-precision=${precision}`, '--enable-comment-stripping', '--indent=none', '--quiet'],
    signal,
  }));
  return code === 0;
}

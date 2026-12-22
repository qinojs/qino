/** Thin wrapper around Pandoc (document → markdown conversion) */
import { probe, runCommand } from "./tryCommand.ts";

export const available = probe('pandoc', ['--version']);

/** Converts input (format `from`) to GitHub-flavored Markdown */
export function run(input: string, from: string, output: string, signal?: AbortSignal): Promise<void> {
  return runCommand('pandoc', ['-f', from, '-t', 'gfm-raw_html', '--wrap=none', '-o', output, input], signal);
}

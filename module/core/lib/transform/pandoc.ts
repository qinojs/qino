/** Thin wrapper around Pandoc (document → markdown conversion) */
import { probe, runCommand } from "./tryCommand.ts";

/** With --sandbox (2.15), else a document could include files of the server. */
export const available = probe('pandoc', ['--sandbox', '--version']);

/** Converts input (format `from`) to GitHub-flavored Markdown */
export function run(input: string, from: string, output: string, signal?: AbortSignal): Promise<void> {
  return runCommand('pandoc', ['--sandbox', '-f', from, '-t', 'gfm-raw_html', '--wrap=none', '-o', output, input], signal);
}

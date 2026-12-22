/** Thin wrapper around pdftotext (Poppler) */
import { probe, runCommand } from "./tryCommand.ts";

export const available = probe('pdftotext', ['-v']);

/** Extracts plain text from a PDF (layout preserved) */
export function run(input: string, output: string, signal?: AbortSignal): Promise<void> {
  return runCommand('pdftotext', ['-layout', '-enc', 'UTF-8', input, output], signal);
}

/** Thin wrapper around ImageMagick (IM6: convert/identify, IM7: magick) */
import { fs } from "../fs.ts";
import { sys } from "../sys.ts";
import { tryCommand } from "./tryCommand.ts";
import { limited } from './limit.ts';

const dec = new TextDecoder();
let _available: Promise<boolean> | null = null;
let _avifSupported: boolean | null = null;

let _convertCmd = 'magick';
let _identifyCmd = 'magick';
let _identifyArgs = ['identify'];


export const available = (): Promise<boolean> => _available ??= detect();

async function detect() {
  if (await tryCommand('magick', ['-version'])) return true;
  if (!await tryCommand('convert', ['-version'])) return false;
  _convertCmd  = 'convert';
  _identifyCmd = 'identify';
  _identifyArgs = [];
  return true;
}

async function checkMagick() {
  if (!await available()) throw new Error('ImageMagick not found. Solution: sudo apt install imagemagick');
}

export async function avifSupported(): Promise<boolean> {
  if (_avifSupported !== null) return _avifSupported;
  if (!await available()) return _avifSupported = false;
  _avifSupported = await sys.command(_convertCmd, {
    args: ['-list', 'format'],
    stdout: 'piped',
    stderr: 'piped',
  }).then(({ stdout }) => dec.decode(stdout).toUpperCase().includes('AVIF'), () => false);
  return _avifSupported;
}

/** What ImageMagick may open, by the first bytes. SVG, MVG or PostScript can name other files to read. */
const FORMATS: [format: string, head: RegExp][] = [
  ['jpeg', /^\xff\xd8\xff/],
  ['png', /^\x89PNG\r\n\x1a\n/],
  ['gif', /^GIF8[79]a/],
  ['webp', /^RIFF....WEBP/s],
  ['avif', /^....ftypavi[fs]/s],
  ['heic', /^....ftyp(hei[cmsx]|hev[cmsx]|mif1|msf1)/s],
  ['tiff', /^(II[*+]\0|MM\0[*+])/],
  ['bmp', /^BM/],
  ['ico', /^\0\0\x01\0/],
  ['psd', /^8BPS/],
  ['pdf', /^%PDF-/],
];

/** Names the format, so ImageMagick does not pick one itself. The content decides: a declared type
 *  may be wrong, or a trap. `input` may end with a frame or page, e.g. `[0]`. */
async function typed(input: string) {
  const head = await new Response(await fs.stream(input.replace(/\[\d+\]$/, ''), { start: 0, end: 15 })).arrayBuffer();
  const start = String.fromCharCode(...new Uint8Array(head));
  const format = FORMATS.find(([, re]) => re.test(start))?.[0];
  if (!format) throw new Error('ImageMagick: unsupported image format');
  return `${format}:${input}`;
}

/** Runs convert/magick [...preArgs, input, ...args, output], the image turned upright: not every format
 *  keeps the orientation a camera noted. preArgs are input-settings that must precede the file (e.g. -density for PDF rasterization). */
export async function run(input: string, args: string[], output: string, opts: { preArgs?: string[]; signal?: AbortSignal } = {}): Promise<void> {
  await checkMagick();
  input = await typed(input);
  const { code, stderr, stdout } = await limited(() => sys.command(_convertCmd, {
    args: [...opts.preArgs ?? [], input, '-auto-orient', ...args, output],
    signal: opts.signal,
    stdout: 'piped',
    stderr: 'piped',
  }));
  if (code !== 0) {
    const msg = dec.decode(stderr).trim() || dec.decode(stdout).trim() || `exit code ${code}`;
    throw new Error(`ImageMagick error: ${msg}`);
  }
}

/** Returns identify format string, e.g. "%wx%h" → "1920x1080" */
export async function identify(input: string, format: string, signal?: AbortSignal): Promise<string> {
  await checkMagick();
  const { code, stdout, stderr } = await sys.command(_identifyCmd, {
    args: [..._identifyArgs, '-format', format, await typed(`${input}[0]`)],
    signal,
    stdout: 'piped',
    stderr: 'piped',
  });
  const out = dec.decode(stdout).trim();
  if (code !== 0 && !out) throw new Error(`ImageMagick error: ${dec.decode(stderr).trim() || `exit code ${code}`}`);
  return out;
}

export function resetCache(): void {
  _available = null;
  _avifSupported = null;
  _convertCmd = 'magick';
  _identifyCmd = 'magick';
  _identifyArgs = ['identify'];
}

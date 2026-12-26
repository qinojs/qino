/** Thin wrapper around FFmpeg */
import { sys } from "../sys.ts";
import { probe } from "./tryCommand.ts";
import { limited } from './limit.ts';

const dec = new TextDecoder();
export const available = probe('ffmpeg', ['-version']);

/** Containers only. A playlist or manifest (HLS, DASH, concat) names other files and addresses, and ffmpeg
 *  opens them, also on our own network. FFmpeg goes by the content, so the declared type does not help. */
const FORMATS = 'mov,matroska,ogg,avi,mp3,flac,wav,aac,mpeg,mpegts';

const run = (args: string[], signal?: AbortSignal) =>
  limited(() => sys.command('ffmpeg', { args: ['-protocol_whitelist', 'file', '-format_whitelist', FORMATS, ...args], signal, stdout: 'piped', stderr: 'piped' }));

/** Write an audio file's cover art to `output` in its original format (usually JPEG).
 *  Throws if there is none. */
export async function coverArt(input: string, output: string, signal?: AbortSignal): Promise<void> {
  const { code, stderr } = await run(['-i', input, '-an', '-vcodec', 'copy', '-y', output], signal);
  if (code !== 0) throw new Error(`FFmpeg error (cover art): ${dec.decode(stderr).trim()}`);
}

/** Write one video frame to `output`; the format follows its extension. */
export async function frame(
  input: string,
  frameIndex: number, // 0-based
  output: string,
  signal?: AbortSignal,
): Promise<void> {
  const { code, stderr } = await run(['-i', input, '-vf', `select=eq(n\\,${frameIndex})`, '-vframes', '1', '-y', output], signal);
  if (code !== 0)
    throw new Error(`FFmpeg Error: ${dec.decode(stderr).trim()}`);
}

export async function audio(input: string, output: string, signal?: AbortSignal): Promise<void> {
  const { code, stderr } = await run(['-i', input, '-map', '0:a:0', '-vn', '-acodec', 'aac', '-b:a', '128k', '-y', output], signal);
  if (code !== 0) {
    const msg = dec.decode(stderr).trim();
    if (/Stream map.*matches no streams|Output file does not contain any stream/.test(msg))
      throw new Error('FFmpeg error (audio): video has no audio stream');
    throw new Error(`FFmpeg error (audio): ${msg}`);
  }
}

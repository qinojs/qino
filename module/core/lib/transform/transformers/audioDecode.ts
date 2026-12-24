import * as nodePath from 'node:path';

import * as ffmpeg from '../ffmpeg.ts';

import type { TransformerDef } from '../types.ts';

export const AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/webm',
]);

export const audioDecode: TransformerDef = {
  name: 'audio-decode',
  phase: 'decode',
  props: [],
  handles: ({ mime, options: o }) =>
    AUDIO_MIMES.has(mime) &&
    (o.w !== undefined || o.h !== undefined || (o.fmt !== undefined && o.fmt !== 'md' && o.fmt !== 'json') || o.q !== undefined) &&
    ffmpeg.available(),
  transform: async (ctx) => {
    const out = nodePath.join(ctx.tmpDir, 'audio-cover.png');
    await ffmpeg.coverArt(ctx.currentPath, out, ctx.signal);
    ctx.currentPath = out;
    ctx.mime = 'image/png';
  },
};

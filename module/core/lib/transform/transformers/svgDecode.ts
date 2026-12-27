import * as nodePath from 'node:path';

import * as rsvg from '../rsvg.ts';
import * as inkscape from '../inkscape.ts';
import { fs } from '../../fs.ts';

import type { TransformContext, TransformerDef } from '../types.ts';

const RASTER = ['png', 'jpg', 'avif'];
/** Size used when neither the SVG nor the request gives one */
const FALLBACK = 512;
const MAX = 9000;

/** Intrinsic aspect ratio from viewBox, else width/height; 1 when unknown. */
async function ratio(path: string) {
  const head = (await new Response(await fs.stream(path, { end: 11_999 })).text()).slice(0, 4000);
  const box = head.match(/viewBox\s*=\s*["']\s*[-\d.eE]+[,\s]+[-\d.eE]+[,\s]+([\d.eE]+)[,\s]+([\d.eE]+)/);
  const size = !box && head.match(/\swidth\s*=\s*["']([\d.]+)[a-z%]*["'][^>]*?\sheight\s*=\s*["']([\d.]+)/);
  const [w, h] = box ? [+box[1], +box[2]] : size ? [+size[1], +size[2]] : [0, 0];
  return w > 0 && h > 0 ? w / h : 1;
}

/** Render size: covers the requested box (`max`: fits inside), so geometry only crops. */
function renderSize({ options: o }: TransformContext, ratio: number): [number, number] {
  const w = Math.min(o.w ?? 0, MAX), h = Math.min(o.h ?? 0, MAX);
  if (!w && !h) return ratio >= 1 ? [Math.round(FALLBACK * ratio), FALLBACK] : [FALLBACK, Math.round(FALLBACK / ratio)];
  if (!w) return [Math.round(h * ratio), h];
  if (!h) return [w, Math.round(w / ratio)];
  const fill = o.max ? Math.min(w / ratio, h) : Math.max(w / ratio, h);
  return [Math.round(fill * ratio), Math.round(fill)];
}

/**
 * Decode phase: renders an SVG when a raster format is requested explicitly, or for OCR. With only `w`/`h`
 * the SVG stays (it scales by itself). ImageMagick's own SVG renderer is not used: without librsvg
 * it drops gradients and colors.
 */
export const svgDecode: TransformerDef = {
  name: 'svg-decode',
  phase: 'decode',
  props: ['w', 'h', 'max', 'fmt'],
  handles: async (ctx) =>
    ctx.mime === 'image/svg+xml' &&
    (RASTER.includes(String(ctx.options.fmt)) || (ctx.options.fmt === 'md' && !!await ctx.transformer.ocrEngine(ctx))) &&
    (await rsvg.available() || await inkscape.available()),
  transform: async (ctx) => {
    const [w, h] = renderSize(ctx, await ratio(ctx.currentPath).catch(() => 1));
    const out = nodePath.join(ctx.tmpDir, 'svg.png');
    const render = await rsvg.available() ? rsvg.run : inkscape.run;
    await render(ctx.currentPath, out, Math.max(w, 1), Math.max(h, 1), ctx.signal);
    ctx.currentPath = out;
    ctx.mime = 'image/png';
    ctx.meta.width = w;
    ctx.meta.height = h;
  },
};

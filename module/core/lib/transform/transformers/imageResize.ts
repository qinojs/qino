import * as nodePath from 'node:path';

import * as magick from '../magick.ts';

import type { TransformerDef } from '../types.ts';

/**
 * Geometry phase: resize + crop with focus point (hpos/vpos).
 * Does not run for animated GIFs.
 */
export const imageResize: TransformerDef = {
  name: 'image-resize',
  phase: 'geometry',
  props: ['w', 'h', 'vpos', 'hpos', 'zoom', 'max'],
  handles: (ctx) =>
    ctx.mime.startsWith('image/') &&
    ctx.mime !== 'image/svg+xml' &&
    !ctx.meta.animated &&
    (!!ctx.options.w || !!ctx.options.h) &&
    magick.available(),
  transform: async (ctx) => {
    const { w: rawW = 0, h: rawH = 0, vpos = 20, hpos = 50, zoom = 0, max } = ctx.options;
    const targetW = Math.min(rawW, 9000);
    const targetH = Math.min(rawH, 9000);

    const [dims, orientation] = (await magick.identify(ctx.currentPath, '%wx%h %[orientation]', ctx.signal)).split(' ');
    let [origW, origH] = dims.split('x').map(Number);
    if (/^(Left|Right)/.test(orientation)) [origW, origH] = [origH, origW]; // lies on its side, magick.run() turns it

    // Prevent upscaling
    let w = targetW ? Math.min(origW, targetW) : 0;
    let h = targetH ? Math.min(origH, targetH) : 0;

    const out = nodePath.join(ctx.tmpDir, 'resized');
    // of several layers, pages or sizes the first; a WebP keeps its frames
    const input = ctx.mime === 'image/webp' ? ctx.currentPath : ctx.currentPath + '[0]';

    let args: string[];
    if (max || h === 0 || w === 0) {
      // Scale only, no crop – '>' prevents upscaling
      args = ['-resize', w && h ? `${w}x${h}>` : w ? `${w}>` : `x${h}>`];
    } else {
      // After limiting upscale, restore the target aspect ratio (PHP: makeProportional)
      if (targetW / targetH > w / h) h = Math.round((targetH / targetW) * w);
      else w = Math.round((targetW / targetH) * h);

      // Scale-to-fill + crop around the focus point
      const scaleDefault = Math.max(w / origW, h / origH);
      const scale = zoom ? Math.max(1 / zoom, scaleDefault) : scaleDefault;

      // Crop offset, like PHP: (remaining space) * position%
      const offset = (restX: number, restY: number) => `+${Math.round(restX * hpos / 100)}+${Math.round(restY * vpos / 100)}`;
      if (scale > scaleDefault) {
        // Zoomed in: crop first, or the whole picture would be enlarged for the small part that shows
        const cutW = Math.min(origW, Math.max(1, Math.round(w / scale)));
        const cutH = Math.min(origH, Math.max(1, Math.round(h / scale)));
        args = ['-crop', `${cutW}x${cutH}${offset(origW - cutW, origH - cutH)}`, '+repage', '-resize', `${w}x${h}!`];
      } else {
        const rW = Math.round(origW * scale);
        const rH = Math.round(origH * scale);
        args = ['-resize', `${rW}x${rH}`, '-crop', `${w}x${h}${offset(rW - w, rH - h)}`, '+repage'];
      }
    }
    await magick.run(input, args, out, { signal: ctx.signal });

    ctx.currentPath = out;
    ctx.meta.width = w || origW;
    ctx.meta.height = h || origH;
    ctx.meta.geometryApplied = true;
  },
};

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

    if (max || h === 0 || w === 0) {
      // Scale only, no crop – '>' prevents upscaling
      const size = w && h ? `${w}x${h}>` : w ? `${w}>` : `x${h}>`;
      await magick.run(input, ['-resize', size], out, { signal: ctx.signal });
    } else {
      // After limiting upscale, restore the target aspect ratio (PHP: makeProportional)
      if (targetW / targetH > w / h) h = Math.round((targetH / targetW) * w);
      else w = Math.round((targetW / targetH) * h);

      // Scale-to-fill + crop around the focus point
      const scaleDefault = Math.max(w / origW, h / origH);
      const scale = zoom ? Math.max(1 / zoom, scaleDefault) : scaleDefault;
      const rW = Math.round(origW * scale);
      const rH = Math.round(origH * scale);

      // Crop offset, like PHP: (remaining space) * position%
      const cropX = Math.round((rW - w) * hpos / 100);
      const cropY = Math.round((rH - h) * vpos / 100);

      await magick.run(
        input,
        [
          '-resize', `${rW}x${rH}`,
          '-crop', `${w}x${h}+${cropX}+${cropY}`,
          '+repage',
        ],
        out,
        { signal: ctx.signal },
      );
    }

    ctx.currentPath = out;
    ctx.meta.width = w || origW;
    ctx.meta.height = h || origH;
    ctx.meta.geometryApplied = true;
  },
};

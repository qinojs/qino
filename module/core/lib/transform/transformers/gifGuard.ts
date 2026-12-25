import * as magick from '../magick.ts';

import type { TransformerDef } from '../types.ts';

/**
 * Decode phase: detects animated GIFs and blocks further transformations.
 * Animated GIFs cannot be cropped/resized without frame loss.
 */
export const gifGuard: TransformerDef = {
  name: 'gif-guard',
  phase: 'decode',
  props: [],
  handles: (ctx) => ctx.mime === 'image/gif' && magick.available(),
  transform: async (ctx) => {
    if (parseInt(await magick.identify(ctx.currentPath, '%n', ctx.signal)) > 1) ctx.meta.animated = true;
  },
};

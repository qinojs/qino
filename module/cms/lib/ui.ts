import type { App, Ctx } from "@qino/qino";

/** The CMS UI module the site chose (settings cms.ui), if linked; "" = the default UI. */
export async function uiModule(app: App): Promise<string> {
  const ui = String(await app.settings.cms.ui ?? "");
  return ui && app.modules.linked(ui) ? ui : "";
}

/** The site's color and what has to follow it: any color may come, so text on it (`--cms-on-color`), links
 *  (`--cms-link`), accents on dark (`--cms-lit`) and large grounds (`--cms-ground`) keep their contrast. Without
 *  a choice these are unset and every UI falls back to its own. The selectors win over a UI module's, the host's rule reaches the shadow root. */
const colorCss = (color: string) => `html:root, html qino-cms {
  --cms-color: ${color};
  --cms-chosen: ${color}; /* --cms-color is always set, this one tells the choice apart */
  --cms-flip: .6; /* lightness from which text on a color is black */
  --cms-on-color: oklch(from ${color} clamp(0, (var(--cms-flip) - l) * 1000, 1) 0 0);
  --cms-lit: oklch(from ${color} max(l, .75) c h);
  --cms-link: light-dark(oklch(from ${color} min(l, .5) c h), var(--cms-lit));
  --cms-ground: light-dark(oklch(from ${color} max(l, .64) c h), oklch(from ${color} min(l, .64) c h));
}`;

/** The CMS UI's stylesheets: cms/pub/css/ui.css, the chosen UI module's pub/ui.css on top, and the chosen color. */
export async function addUiStyles(ctx: Ctx): Promise<void> {
  const url = ctx.req.moduleUrl;
  const ui = await uiModule(ctx.app);
  ctx.res.html.styles.add(url + "cms/pub/css/ui.css");
  if (ui) ctx.res.html.styles.add(url + ui + "/pub/ui.css");
  const color = String(await ctx.app.settings.cms.uiColor ?? "");
  if (/^#[\da-f]{6}$/i.test(color)) ctx.res.html.inlineStyles.add(colorCss(color));
}

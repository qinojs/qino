import type { App, Ctx } from "@qino/qino";

/** The CMS UI module the site chose (settings cms.ui), if linked; "" = the default UI. */
export async function uiModule(app: App): Promise<string> {
  const ui = String(await app.settings.cms.ui ?? "");
  return ui && app.modules.linked(ui) ? ui : "";
}

/** The CMS UI's stylesheets: cms/pub/css/ui.css, and the chosen UI module's pub/ui.css on top. */
export async function addUiStyles(ctx: Ctx): Promise<void> {
  const url = ctx.req.moduleUrl;
  const ui = await uiModule(ctx.app);
  ctx.res.html.styles.add(url + "cms/pub/css/ui.css");
  if (ui) ctx.res.html.styles.add(url + ui + "/pub/ui.css");
}

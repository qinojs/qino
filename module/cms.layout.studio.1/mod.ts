import { cms } from "@qino/qino/cms";

import { draft } from "./lib/compose.ts";
import { editable } from "./lib/css.ts";
import { site } from "./lib/site.ts";

import type { App } from "@qino/qino";

export { setReader } from "./lib/visit.ts";

/** First design only. A later wish belongs in the setup bar, with preview and undo. `page` describes the sections. */
export async function designFor(app: App, wish: string, { page = "", signal }: { page?: string; signal?: AbortSignal } = {}): Promise<boolean> {
  if (!app.modules.linked("ai") || !wish.trim()) return false;
  try {
    const sheet = site(app), layout = await cms(app).layoutPage("cms.layout.studio.1");
    if (layout.settings.design() || (await sheet.get())?.current !== "") return false;
    const { css, fonts } = await draft(app, { wish: wish.slice(0, 1000), html: page, signal });
    signal?.throwIfAborted();
    await sheet.save(editable(css), "", async () => { if (fonts) await layout.settings.design(fonts); });
    return true;
  } catch (e) { console.error("[cms.layout.studio.1]", e); return false; }
}

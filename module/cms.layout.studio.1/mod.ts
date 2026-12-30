import { cms } from "@qino/qino/cms";

import { draft } from "./lib/compose.ts";
import { editable } from "./lib/css.ts";
import { site } from "./lib/site.ts";

import type { App } from "@qino/qino";

export { setReader } from "./lib/visit.ts";

/** First design only. A later wish belongs in the setup bar, with preview and undo. */
export async function designFor(app: App, text: string, opts: Parameters<typeof draft>[3] & { page?: string } = {}): Promise<boolean> {
  if (!app.modules.linked("ai") || !text.trim()) return false;
  try {
    const layout = await cms(app).layoutPage("cms.layout.studio.1");
    if (layout.settings.design() || (await site(app).get())?.current !== "") return false;
    const home = await cms(app).nodeByPath(["home"]);
    const main = (await home?.conts())?.find(node => node.vs.name === "main");
    const sections = (await main?.conts())?.map(node => node.id);
    const page = sections?.length === 1 ? "1: text with h1 and a contact button." : opts.page ?? "Editable sections. The title may be inside the first text block.";
    const { css, fonts } = await draft(app, text.slice(0, 1000), page, { ...opts, sections });
    opts.signal?.throwIfAborted();
    await site(app).save(editable(css), "", async () => { if (fonts) await layout.settings.design(fonts); });
    return true;
  } catch (e) { console.error("[cms.layout.studio.1]", e); return false; }
}

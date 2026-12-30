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
    const cm = cms(app), sheet = site(app), layout = await cm.layoutPage("cms.layout.studio.1");
    if (layout.settings.design() || (await sheet.get())?.current !== "") return false;
    const home = await cm.nodeByPath(["home"]);
    const main = (await home?.conts())?.find(node => node.vs.name === "main");
    const sections = (await main?.conts())?.filter(node => node.vs.module === "cms.cont.section").map(node => node.id);
    const page = sections?.length === 1 ? "1: text with h1 and a contact button." : opts.page ?? "Editable sections. The title may be inside the first text block.";
    const { css, fonts } = await draft(app, text.slice(0, 1000), page, opts);
    opts.signal?.throwIfAborted();
    await sheet.save(editable(css), "", async () => { if (fonts) await layout.settings.design(fonts); }, sections);
    return true;
  } catch (e) { console.error("[cms.layout.studio.1]", e); return false; }
}

import { cms } from "@qino/qino/cms";

import { palettes } from "./pub/colors.js";
import { design } from "./pub/design.js";
import FONTS from "./pub/fonts.json" with { type: "json" };
import { ask, suggest } from "./pub/wish.js";

import type { App } from "@qino/qino";

export { setReader } from "./lib/visit.ts";

const NAME = "cms.layout.studio.1";

/** Gives the site the likeliest design for a description, such as its title: what the model is sure of changes,
 *  the rest stays. False where no model answers; then nothing changes. */
export async function designFor(app: App, text: string, opts: { signal?: AbortSignal } = {}): Promise<boolean> {
  if (!app.modules.linked("ai") || !text.trim()) return false;
  const { decide } = await import("@qino/qino/ai");
  const layout = await cms(app).layoutPage(NAME), current = design(layout.settings.design(), FONTS);
  const { content, questions } = ask(text, current);
  const answers = await decide(app, { content, questions }, opts).catch((e) => console.error(`[${NAME}]`, e));
  if (!answers) return false;
  const [best] = suggest(answers, current, false);
  const colors = app.settings.identity.brand;
  if (best.color) {
    const all: Record<string, Record<string, string>> = palettes(best.color);
    for (const [key, value] of Object.entries(all[best.palette ?? "clear"])) await colors[key](value);
  }
  await layout.settings.design(design({ ...current, ...best.design }, FONTS));
  return true;
}

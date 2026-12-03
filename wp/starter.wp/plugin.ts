import { ensureTerm } from "../wp.taxonomy/mod.ts";

import type { App } from "@qino/qino";

/** Seed default WordPress-like "Uncategorized" category on first install. */
export async function install({ app }: { app: App }): Promise<void> {
  await ensureTerm(app, "category", "Uncategorized", { slug: "uncategorized" });
}

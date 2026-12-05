// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { addUiStyles } from "../lib/ui.ts";

const ctxFor = (ui: string, linked: string[]) => ({
  req: { moduleUrl: "/m/" },
  res: { html: { styles: new Set<string>() } },
  app: { settings: { cms: { ui } }, modules: { linked: (name: string) => linked.includes(name) ? {} : undefined } },
}) as any;

test("cms addUiStyles: the chosen UI module's ui.css goes on top of the default", async () => {
  const ctx = ctxFor("cms.ui.x", ["cms.ui.x"]);
  await addUiStyles(ctx);
  assertEquals([...ctx.res.html.styles], ["/m/cms/pub/css/ui.css", "/m/cms.ui.x/pub/ui.css"]);
});

test("cms addUiStyles: an unlinked or empty choice falls back to the default UI", async () => {
  for (const ctx of [ctxFor("cms.ui.gone", []), ctxFor("", [])]) {
    await addUiStyles(ctx);
    assertEquals([...ctx.res.html.styles], ["/m/cms/pub/css/ui.css"]);
  }
});

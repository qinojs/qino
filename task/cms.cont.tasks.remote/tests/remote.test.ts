import { test } from "node:test";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const render = async (userId: number, link: string) => {
  const frames: Record<string, true> = {};
  const t = Object.assign((s: TemplateStringsArray) => Promise.resolve(s[0]), { in: () => t }) as never as { in: () => unknown };
  const out = String(await cms.node.render({ app: { t }, settings: { link: () => link } } as never,
    { ctx: { userId, res: { headers: new Headers(), csp: { "frame-src": frames } } } } as never));
  return { out, frames: Object.keys(frames) };
};

test("the frame for signed-in users only, as the link gives the access", async () => {
  const link = "https://other.test/task/link?token=tl_x";
  const { out, frames } = await render(7, link);
  assertStringIncludes(out, `src="${link}"`);
  assertEquals(frames, ["https://other.test"]);
  assertEquals((await render(0, link)).out.includes("tl_x"), false);
  for (const bad of ["", "javascript:alert(1)", "nonsense"]) assertEquals((await render(7, bad)).out.includes("<iframe"), false);
});

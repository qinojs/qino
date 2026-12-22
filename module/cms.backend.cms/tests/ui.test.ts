// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const nodeWith = (linked: string[]) => {
  const saved: unknown[] = [];
  const app = { modules: { linked: () => linked.map((name) => ({ name })) }, settings: { cms: { ui: (v: unknown) => saved.push(v), uiColor: (v: unknown) => saved.push(v) } } };
  return { node: { app } as any, saved };
};

test("cms.backend.cms: the UI choice takes a linked cms.ui.* module or the default", async () => {
  const { node, saved } = nodeWith(["cms", "cms.ui.clean"]);
  assertEquals(await cms.node.api(node, { ui: "cms.ui.clean" }), { done: true });
  assertEquals(await cms.node.api(node, { ui: "" }), { done: true });
  assertEquals(saved, ["cms.ui.clean", ""]);
  await assertRejects(() => cms.node.api(node, { ui: "cms.ui.gone" }), Error, "Unknown UI module");
  await assertRejects(() => cms.node.api(node, { ui: "cms" }), Error, "Unknown UI module");
  assertEquals(await cms.node.api(node, {}), false);
});

test("cms.backend.cms: the UI color is #rrggbb or empty", async () => {
  const { node, saved } = nodeWith([]);
  assertEquals(await cms.node.api(node, { uiColor: "#ffcc00" }), { done: true });
  assertEquals(await cms.node.api(node, { uiColor: "" }), { done: true });
  assertEquals(saved, ["#ffcc00", ""]);
  await assertRejects(() => cms.node.api(node, { uiColor: "red" }), Error, "Not a color");
});

// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { cms } from "../mod.ts";
import { Node } from "../lib/Node.ts";

/** A node without texts yet; `links` are the page_text rows written. */
function fixture() {
  const links: string[] = [];
  const text = (id: number) => ({ id });
  const app: any = {
    db: {
      indexCol: () => new Promise((r) => setTimeout(() => r(new Map()), 1)),
      transaction: (fn: () => unknown) => fn(),
      table: () => ({ insert: ({ name }: any) => (links.push(name), Promise.resolve("1")) }),
    },
    dbTexts: { generate: () => Promise.resolve(text(links.length + 1)), text },
  };
  return { node: new Node({ app } as any, 1), links };
}

test("Node: texts created in parallel are all known afterwards, none is created twice", async () => {
  const { node, links } = fixture();
  const names = ["intro", "contact", "rights"];
  await Promise.all(names.map((name) => node.text(name)));
  await Promise.all(names.map((name) => node.text(name)));
  assertEquals(links.sort(), [...names].sort());
});

test("cms: a text two requests ask for first at the same time is created once", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  const node = await cms(app).node(1);
  const [a, b] = await Promise.all([node.text("fresh"), node.text("fresh")]);
  assertEquals(a.id, b.id);
  assertEquals((await node.texts()).get("fresh")!.id, a.id);
});

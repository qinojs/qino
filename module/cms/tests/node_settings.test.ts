// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { Node } from "../lib/Node.ts";

const schema = {
  properties: {
    width: { type: "string", default: "u2-width" },
  },
};

function node(settings?: string) {
  const app = {
    db: { table: () => ({ update: () => Promise.resolve() }) },
    modules: { get: () => ({ plugin: { cms: { node: { settingsSchema: schema } } } }) },
  };
  return new Node({ app, fire: () => Promise.resolve() } as any, 1, {
    id: 1,
    module: "test",
    type: "c",
    title_id: 1,
    ...(settings === undefined ? {} : { settings }),
  });
}

test("Node settings read schema defaults without storing them", async () => {
  const untouched = await node().init();
  assertEquals(untouched.settings.width(), "u2-width");
  assertEquals(untouched.vs.settings, undefined);

  const wide = await node('{"width":""}').init();
  assertEquals(wide.settings.width(), "");
});

test("Node settings set one after the other are all kept", async () => {
  const cont = await node("{}").init();
  await cont.settings.a(1);
  await cont.settings.b(2);
  assertEquals(cont.settings.b(), 2);
  await cont.settings.c(3);
  assertEquals(cont.vs.settings, '{"a":1,"b":2,"c":3}');
});

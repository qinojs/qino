import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { Node } from "../lib/Node.ts";

// null inherits from the parent, each field on its own; 0 is "no limit"
const chain = (...levels: [start: number | null, end: number | null][]) => {
  let parent: any;
  for (const [online_start, online_end] of levels.toReversed()) {
    const up = parent;
    parent = { vs: { online_start, online_end }, parent: () => Promise.resolve(up) };
  }
  return parent;
};
const isOnline = (node: unknown) => Node.prototype.isOnline.call(node as Node);
const now = Math.floor(Date.now() / 1000), day = 86400;

test("Node.isOnline inherits start and end separately along the parents", async () => {
  assertEquals(await isOnline(chain([0, 0])), true);
  assertEquals(await isOnline(chain([null, null])), true); // root without values: no limits
  assertEquals(await isOnline(chain([null, null], [now + day, 0])), false); // start inherited
  assertEquals(await isOnline(chain([null, now - day], [now - 2 * day, 0])), false); // own end, inherited start
  assertEquals(await isOnline(chain([0, null], [now + day, now + 2 * day])), true); // own start wins
  assertEquals(await isOnline(chain([null, null], [null, now - day], [0, 0])), false); // two levels up
});

test("Node.isOnline stops as soon as both limits are known", async () => {
  const node = chain([null, 0], [0, null]);
  (await node.parent()).parent = () => { throw new Error("Unexpected parent lookup"); };
  assertEquals(await isOnline(node), true);
});

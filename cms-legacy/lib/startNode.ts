import type { Node } from "@qino/qino/cms";

/** Where a legacy navigation starts: `startPage`, else its own page; `startLevel` wins over both. */
export async function startNode(node: Node, active: Node): Promise<Node> {
  const startId = Number(await node.settings.startPage);
  const start = startId ? await node.cms.node(startId) : await node.page();
  const startLevel = Number(await node.settings.startLevel);
  return startLevel ? await active.parent(startLevel) ?? start : start;
}

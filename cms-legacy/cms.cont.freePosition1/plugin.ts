import { freePosition } from "../lib/freePosition.ts";

import type { Node } from "@qino/qino/cms";

const render = (node: Node) => freePosition(node, node.cont("1"));

export const cms = { node: { render } };

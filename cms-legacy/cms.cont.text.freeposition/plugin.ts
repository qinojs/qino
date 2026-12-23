import { freePosition } from "../lib/freePosition.ts";

import type { Node } from "@qino/qino/cms";

const render = (node: Node) => freePosition(node, node.showText("main"));

export const cms = { node: { render } };

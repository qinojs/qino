import { cms as shell } from "../lib/customLayout.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { settingsSchema } from "../lib/customLayout.ts";

function render(node: Node, data: { ctx: Ctx }) {
  const { styles } = data.ctx.res.html;
  const { dataUrl } = node.module!;

  // The PHP module included these two unconditionally.
  styles.add(dataUrl + "pub/base.css");
  styles.add(dataUrl + "pub/custom.css");

  return shell.node.render(node, data);
}

export const cms = { node: { render } };

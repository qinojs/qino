import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/**
 * A list of similar entries: cards, teasers, staff, opening hours. `default module` defines the
 * entry type, so "Add entry" needs no module picker. Successor of `cms.cont.items2`.
 */

const settingsSchema = {
  properties: {
    "default module": {
      type: "string",
      default: "cms.cont.flexible",
      description: "Module of a new entry. cms.cont.flexible holds anything; a purpose-built module keeps the list uniform.",
    },
    "add position": {
      type: "string",
      enum: ["bottom", "top"],
      default: "bottom",
      description: "Where a new entry appears. A menu grows at the end, a list of news at the beginning.",
    },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  // in the head, not left to u2/auto.js: before the grid applies, images in it measure the full width
  u2.assets(ctx, ["class/grid/grid.css"]);
  let conts = await node.conts();

  if (!conts.length && await node.edit()) { // Seed editable lists; cont() invalidates the cached children.
    let module = String(node.settings["default module"]());
    // an editor wrote the setting: only what any editor may insert, whoever looks at the list
    if (await node.cms.moduleAccess(module) < 3) {
      console.warn(`${module} is not created as first entry (node ${node.id}): not every editor may insert it`);
      module = settingsSchema.properties["default module"].default;
    }
    await node.cont("first", { module });
    conts = await node.conts();
  }

  return html.async`<div class=u2-grid>${conts}</div>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    widget: "pub/widget.js",
    css: ["pub/main.css"],
  },
};

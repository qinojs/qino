import { html } from "@qino/qino";

import type { HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** `content` moved out of the flow by the settings `top` and `left`, in px. */
export async function freePosition(node: Node, content: unknown): Promise<HtmlString> {
  const px = async (key: string, fallback: number) => Math.max(-10000, Math.min(10000, Number(await node.settings[key]) || fallback));
  return html.async`<div style="position:absolute;height:0"><div style="position:relative;top:${px("top", 30)}px;left:${px("left", -30)}px;z-index:1">${content}</div></div>`;
}

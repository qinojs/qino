import { cms } from "@qino/qino/cms";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** True when a request path targets the Qino backend (with or without language prefix). */
export const isBackendPath = (appPath: string): boolean => /(^|\/)backend(\/|$)/.test(appPath);

/** Collect all site pages below root (skipping `backend` and `system` subtrees). */
export async function sitePages(app: App, limit = 150): Promise<Node[]> {
  const root = await cms(app).node(1);
  const pages: Node[] = [];
  const walk = async (node: Node) => {
    for (const child of (await node.children({ type: "p" })).values()) {
      if (child.vs.name === "backend" || child.vs.name === "system") continue;
      pages.push(child);
      if (pages.length < limit) await walk(child);
    }
  };
  await walk(root);
  return pages;
}

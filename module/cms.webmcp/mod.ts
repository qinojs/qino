import { toTools, walk } from "@qino/qino";

import type { ApiTree, Ctx, Method } from "@qino/qino";

/** WebMCP tools: the MCP tool shape (from toTools) plus method and path. Filtered by `access`;
 *  `guard` is checked when called. */
export async function webmcpTools(tree: ApiTree, ctx: Ctx): Promise<{ name: string; description: string; inputSchema: Record<string, unknown>; method: Method; path: string }[]> {
  const meta = new Map(toTools(tree).map((t) => [t.name, t]));
  const items = await Promise.all(walk(tree).map(async (r) => {
    const t = r.verb.access ? meta.get(r.name) : undefined;
    if (!t || !(await r.verb.access!(ctx))) return null;
    return { name: t.name, description: t.description, inputSchema: t.parameters, method: r.method, path: r.segments.join("/") };
  }));
  return items.filter((t) => t !== null);
}

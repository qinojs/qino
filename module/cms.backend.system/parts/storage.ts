import { statfs } from "node:fs/promises";
import { fs, html } from "@qino/qino";

import { sizeTable } from "../lib/sizeTable.ts";

import type { HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Size } from "../lib/sizeTable.ts";

/** Bytes below `root`, and those of each folder on the second level (`cache/core`, `data/cms` …). */
export async function diskUsage(root: string): Promise<{ total: number; folders: Size[] }> {
  const folders: Size[] = [];
  async function walk(path: string, depth: number): Promise<number> {
    const sizes = await Promise.all((await fs.list(root + path).catch(() => [])).map(async (entry) => {
      const rel = path + entry.name;
      if (!entry.isDirectory) return await fs.size(root + rel, { ttl: 0 }) ?? 0;
      const size = await walk(rel + "/", depth + 1);
      if (depth === 1) folders.push([rel, size]);
      return size;
    }));
    return sizes.reduce((sum, size) => sum + size, 0);
  }
  return { total: await walk("", 0), folders };
}

export default async function storage(node: Node): Promise<HtmlString> {
  const { app } = node;
  const { t } = app;
  const [{ total, folders }, disk] = await Promise.all([
    diskUsage(app.dir),
    statfs(app.dir).catch(() => undefined), // not every platform and permission set has it
  ]);
  const totals = await html.async`
    <tr>
      <td>${t`Used by this app`}
      <td style="text-align:right"><u2-bytes>${total}</u2-bytes>
    ${disk ? html.async`<tr>
      <td>${t`Free disk space`}
      <td style="text-align:right"><u2-bytes>${disk.bavail * disk.bsize}</u2-bytes>` : ""}`;
  return sizeTable(app, t`Largest folders`, totals, folders);
}

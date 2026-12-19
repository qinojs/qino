import { readdir, rm, stat } from "node:fs/promises";
import { Output } from "@qino/qino";

import type { App } from "@qino/qino";

export const MB = 1024 * 1024;
const DERIVED = new Set(["cache", "tmp"]); // comes back on demand

/** Bytes below a folder, without the named entries of its top level. */
async function sizeOf(path: string, skip?: Set<string>): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  const sizes = await Promise.all(entries.filter((e) => !skip?.has(e.name)).map(async (e) =>
    e.isDirectory() ? sizeOf(`${path}/${e.name}`) : (await stat(`${path}/${e.name}`).catch(() => undefined))?.size ?? 0));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** What a site uses. The pool keeps it while the site sleeps, so a new start brings no new mails. */
export class Usage {
  bytes?: number;
  #day = "";
  #mails = 0;

  /** Walks the folder; in between, new files are added up. */
  async measure(dir: string): Promise<number> { return this.bytes = await sizeOf(dir, DERIVED); }

  /** Counts one more mail today, unless there were `max`. */
  mail(max: number): boolean {
    const day = new Date().toISOString().slice(0, 10);
    if (day !== this.#day) [this.#day, this.#mails] = [day, 0];
    return this.#mails < max && !!++this.#mails;
  }
}

/** Refuses files beyond `mb()`, whichever way they come in. */
export function limitFiles(app: App, usage: Usage, mb: () => number, full: string): void {
  const check = async ({ table, data }: { table: unknown; data: unknown }) => {
    const { md5, size } = data as { md5?: string; size?: number };
    if (String(table) !== "file" || !md5 || !size) return;
    const bytes = (usage.bytes ?? 0) + Number(size);
    if (bytes <= mb() * MB) return void (usage.bytes = bytes);
    // the bytes are already in place; no row will name them
    if (!await app.db.one`SELECT 1 FROM file WHERE md5 = ${md5}`) await rm(`${app.dir}data/core/file/${md5}`, { force: true });
    throw new Output({ error: full }, { status: 507 });
  };
  app.db.on("table:insert-before", check);
  app.db.on("table:update-before", check);
}

export async function dropCache(dir: string, mb: number): Promise<void> {
  if (await sizeOf(dir + "cache") > mb * MB) await rm(dir + "cache", { recursive: true, force: true });
}

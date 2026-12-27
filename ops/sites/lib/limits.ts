import { readdir, rm, stat } from "node:fs/promises";
import { fs, Output } from "@qino/qino";

import type { App } from "@qino/qino";

export const MB = 1024 * 1024;
const SMALL = 64 * 1024;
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
    if (!await app.db.one`SELECT 1 FROM file WHERE md5 = ${md5} LIMIT 1`) await rm(`${app.dir}data/core/file/${md5}`, { force: true });
    throw new Output({ error: full }, { status: 507 });
  };
  app.db.on("table:insert-before", check);
  app.db.on("table:update-before", check);
}

/** Everyone may ask for a picture in any size, and each is kept: beyond `mb` they go, and come back on demand. */
export async function dropCache(dir: string, mb: number): Promise<void> {
  const files = dir + "cache/core/file"; // the only ones visitors can multiply; safe while the site runs
  if (await sizeOf(files) > mb * MB) await fs.remove(files, { recursive: true });
}

/** Bodies are read into memory, and a multiple of their size. All sites share it, so only `max` bytes come in at
 *  once, half of them for one site. As much again may wait, the rest is refused: what waits fills the system's
 *  network buffers. Small ones pass. */
export class Intake {
  #max: number;
  #sum = 0;
  #sites = new Map<string, number>();
  #waiting: (() => void)[] = [];
  #queued = 0;

  constructor(max: number) { this.#max = max; }

  #fits(site: string, bytes: number) {
    const own = this.#sites.get(site) ?? 0; // a single one always fits
    return (!this.#sum || this.#sum + bytes <= this.#max) && (!own || own + bytes <= this.#max / 2);
  }

  #add(site: string, bytes: number) {
    this.#sum += bytes;
    const own = (this.#sites.get(site) ?? 0) + bytes;
    own ? this.#sites.set(site, own) : this.#sites.delete(site);
  }

  /** Runs `fn` as soon as there is room for `bytes`; undefined where too many wait already. */
  async run<T>(site: string, bytes: number, fn: () => Promise<T>): Promise<T | undefined> {
    if (bytes <= SMALL) return fn();
    if (!this.#fits(site, bytes)) {
      if (this.#queued + bytes > this.#max) return;
      this.#queued += bytes;
      while (!this.#fits(site, bytes)) await new Promise<void>((done) => this.#waiting.push(done));
      this.#queued -= bytes;
    }
    this.#add(site, bytes);
    try { return await fn(); }
    finally {
      this.#add(site, -bytes);
      for (const done of this.#waiting.splice(0)) done();
    }
  }
}

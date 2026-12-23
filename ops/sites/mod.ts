import { open } from "./lib/socket.ts";

import type { App } from "@qino/qino";
import type { Pool } from "./lib/Pool.ts";

export { isName, Pool } from "./lib/Pool.ts";
export type Site = Awaited<ReturnType<Pool["list"]>>[number];

const path = async (app: App) => String(await app.settings.sites.socket);

/** Ask the pool; for the verbs see `Pool.listen`. */
export async function ask(app: App, verb: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, close } = await open(await path(app), verb, args);
  close();
  return data;
}

/** A site as a tar.gz, streamed. */
export const pack = async (app: App, name: string): Promise<ReadableStream<Uint8Array>> =>
  ReadableStream.from((await open(await path(app), "pack", { name })).rest) as ReadableStream<Uint8Array>;

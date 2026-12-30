import { ipKey } from "./ipKey.ts";

import type { App } from "@qino/qino";

const HOUR = 3600_000;
const FREE = 40;     // new variants of one file an address may ask for per hour
const WEIGHT = 2;    // of each one more
const MAX = 1000;    // at most this many addresses with a file tracked, the oldest go first
const KNOWN = 10_000; // variants remembered

/** Reports who asks for ever new variants of the same image: each can start a conversion. Many
 *  images are normal (a gallery, a site with an empty cache), many sizes of one are not. A variant
 *  counts only for the first who asks: many visitors may share an address, but also the sizes. */
export function imageVariants(app: App, signal: AbortSignal): void {
  const known = new Set<string>();
  const seen = new Map<string, { since: number; count: number }>();
  app.on("route", ({ ctx }) => {
    const path = ctx.req.appPath;
    if (!path.startsWith("dbFile/") || ctx.userId) return; // who edits tries out many
    const [, id, ...rest] = path.split("/");
    const variant = rest.slice(0, -1).join("/").slice(0, 200); // without the name
    if (!variant) return;
    const file = Number(id);
    const wanted = file + "/" + variant;
    if (known.has(wanted)) return;
    if (known.size >= KNOWN) known.delete(known.values().next().value!);
    known.add(wanted);

    const key = ipKey(ctx.req.clientIp) + " " + file;
    let e = seen.get(key);
    if (!e || Date.now() - e.since > HOUR) {
      seen.delete(key);
      if (seen.size >= MAX) seen.delete(seen.keys().next().value!);
      seen.set(key, e = { since: Date.now(), count: 0 });
    }
    if (++e.count <= FREE) return;
    app.fire("suspicious", { ctx, weight: WEIGHT, reason: `image variants: file ${file}` }).catch(() => {});
  }, { signal });
}

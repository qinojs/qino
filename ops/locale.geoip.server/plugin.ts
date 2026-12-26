import { Output } from "@qino/qino";
import { geoip, SERVER_MAX, SERVER_ROUTE } from "@qino/qino/locale.geoip";

import type { App } from "@qino/qino";

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  geoip.lookup(app, []).catch((e) => console.error("[locale.geoip.server]", e)); // loads the table now, not on the first question
  // before the request gets a session and a log entry: it comes from a server
  app.on("request-start", ({ request, base }) => {
    if (request.url.endsWith(base + SERVER_ROUTE)) return answer(app, request);
  }, { signal });
}

async function answer(app: App, request: Request) {
  const ips = await request.json().catch(() => undefined);
  if (!Array.isArray(ips) || ips.length > SERVER_MAX) throw new Output(`POST a JSON list of at most ${SERVER_MAX} addresses`, { status: 400 });
  const country = await geoip.lookup(app, []);
  // not "unknown", which would be remembered over there
  if (!await geoip.size(app)) throw new Output("The table is loading", { status: 503 });
  throw new Output(ips.map((ip) => country(String(ip)) ?? null));
}

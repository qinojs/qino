import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { App } from "@qino/qino";

export const settingsSchema = {
  properties: {
    enabled: { type: "boolean", default: false, description: "Enable site-wide maintenance / coming soon screen (HTTP 503)." },
    title: { type: "string", default: "Maintenance", description: "Heading shown on the maintenance page." },
    message: { type: "string", default: "We are performing scheduled maintenance and will be back shortly.", description: "Message shown to visitors." },
    retryAfter: { type: "integer", default: 3600, minimum: 60, description: "Retry-After header value in seconds." },
    allowPaths: { type: "string", default: "backend,login,system/,dbFile/", description: "Comma-separated path prefixes that remain reachable while maintenance is active." },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", async ({ ctx }) => {
    const path = ctx.req.appPath;
    if (ctx.user || path.startsWith("api/")) return;
    const set = app.settings["wp.maintenance"];
    if (!await set.enabled) return;
    const allow = String(await set.allowPaths ?? "backend,login,system/,dbFile/")
      .split(",")
      .map((p) => p.trim().replace(/^\/+/, ""))
      .filter(Boolean);
    // pages have their language in front: en/system/login
    const bare = app.languages.all.includes(path.split("/", 1)[0]) ? path.slice(path.indexOf("/") + 1) : path;
    if (allow.some((prefix) => path.startsWith(prefix) || bare.startsWith(prefix))) return;

    const [title, message, retryAfter] = await Promise.all([set.title, set.message, set.retryAfter]);
    ctx.res.headers.set("Retry-After", String(Number(retryAfter) || 3600));
    ctx.res.headers.set("Cache-Control", "no-store");
    await u2.page(ctx, String(title || "Maintenance"), html`<p>${message}</p>`, { status: 503 });
  }, { signal });
}

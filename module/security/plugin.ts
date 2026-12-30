import { betaHoneypots } from "./lib/betaHoneypots.ts";
import { gate, load, reportCtx } from "./lib/guard.ts";
import { imageVariants } from "./lib/imageVariants.ts";
import { robotsHoneypot } from "./lib/robotsHoneypot.ts";
import { foreignPaths, suspiciousPaths } from "./lib/pathReports.ts";

import type { App } from "@qino/qino";

export const dbSchema = {
  properties: {
    score_log_ip_suspicious: {
      description: "How suspicious each client address is, by reports (score)",
      additionalProperties: { properties: { ip_id: { type: "integer", "x-qg-parent": "log_ip" } } },
    },
  },
};

export const settingsSchema = {
  properties: {
    foreignPaths: { type: "boolean", default: true, description: "Count 404s on paths of other systems (*.php, wp-admin, js/). Turn off for a while after replacing an old site." },
    betaHoneypots: { type: "boolean", default: false, description: "Enable experimental honeypots (trap decoy links, HTML comment & hidden link, URL exploit patterns)." },
  },
};

export async function init(app: App, { signal }: { signal: AbortSignal }): Promise<void> {
  await load(app);
  app.on("suspicious", ({ ctx, weight = 1, reason = "" }) => reportCtx(ctx, weight, reason), { signal });
  app.on("request-start", ({ request, peerAddr }) => gate(app, request, peerAddr), { signal });

  robotsHoneypot(app, signal);
  betaHoneypots(app, signal);
  suspiciousPaths(app, signal);
  foreignPaths(app, signal);
  imageVariants(app, signal);
}

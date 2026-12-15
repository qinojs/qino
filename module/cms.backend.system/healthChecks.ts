import { hee, sql } from "@qino/qino";

import { liveInstances } from "./lib/instanceMarker.ts";

import type { App } from "@qino/qino";
import type { HealthChecks } from "./lib/healthRegistry.ts";

const MAX_CLOCK_DRIFT = 60; // seconds

export function healthChecks(app: App): HealthChecks {
  return {
    error: {
      // Nothing separates the instances below dir, so they overwrite each other's module files.
      "dir shared with another instance": async () => {
        const n = await liveInstances(app.dir);
        if (n < 2) return;
        return { info: `${n} instances use ${hee(app.dir)} — give each its own dir, or they share data/, cache/ and tmp/` };
      },
    },
    warning: {
      "database clock differs": async () => {
        const dbTime = Number(await app.db.one`${sql.raw(UNIX_NOW[app.db.dialect] ?? UNIX_NOW.mysql)}`);
        const drift = Math.round(Math.abs(Date.now() / 1000 - dbTime));
        if (drift <= MAX_CLOCK_DRIFT) return;
        return { info: `${drift} seconds apart from this server — synchronize both clocks` };
      },
    },
  };
}

const UNIX_NOW: Record<string, string> = {
  mysql: "SELECT UNIX_TIMESTAMP()",
  postgres: "SELECT EXTRACT(EPOCH FROM now())",
  sqlite: "SELECT strftime('%s','now')",
};

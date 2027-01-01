import { Access, html, Output, sql, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

// Exclude volatile session/request logs and credential/secret tables from browser-downloadable snapshots.
const SKIP_TABLES = new Set([
  "sess", "log", "log_url", "log_ip", "log_user_agent",
  "usr", "client", "api_key", "oauth_token", "oauth_client", "usr_auth_factor", "usr_auth_attempt", "ticket", "qg_setting",
  "oauth_provider", "oauth_grant", "usr_contact_verification", "webauthn_challenge", "webauthn_credential", "webpush_subscription",
  "ai_provider", "ai_proxy_client", "reporting_instance", "fin_hosting_source",
  "wp_webhook", "wp_page_password", "wp_preview_token",
]);
const SECRET = /token|secret|password/; // columns left out of the tables that stay

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Site Backup", de: "Site-Backup" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

const exportable = (app: App) => Object.keys(app.db.tables).filter((n) => !SKIP_TABLES.has(n) && !n.startsWith("sqlite_"));

/** Dump all application tables (excluding volatile session/request logs) into a portable JSON snapshot. */
export async function createJsonSnapshot(app: App): Promise<{ created: number; tables: Record<string, unknown[]> }> {
  const tables: Record<string, unknown[]> = {};
  for (const table of exportable(app)) {
    const rows = await app.db.query`SELECT * FROM ${sql.id(table)}`;
    tables[table] = rows.map((row) => Object.fromEntries(Object.entries(row).filter(([column]) => !SECRET.test(column))));
  }
  return { created: unixTime(), tables };
}

function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in(name);
  const tables = exportable(node.app);

  return html.async`<div class=u2-card style="max-width:42rem">
    <div class=-head>${t`Standalone Site Backup`}</div>
    <p>${t`Export all application tables (${tables.length}) as a portable JSON snapshot directly from the browser — no server daemon required.`}</p>
    <p><a href="${ctx.req.appUrl}api/${name}/download" download="qino-backup.json"><button type=button>${t`Download JSON backup`}</button></a></p>
  </div>`;
}

export function backendDashboardWidget(app: App): Promise<HtmlString> {
  return html.async`<div class=-body><b>${exportable(app).length}</b> ${app.t`tables ready to export`}</div>`;
}

export const cms = { node: { access: 1, render } };

export const api = {
  download: {
    get: {
      description: "Download a portable JSON backup of all application tables",
      access: Access.SUPERUSER,
      execute: async (_args: unknown, ctx: Ctx) => {
        const snap = await createJsonSnapshot(ctx.app);
        const filename = `qino-backup-${new Date().toISOString().slice(0, 10)}.json`;
        throw new Output(JSON.stringify(snap, null, 2), {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        });
      },
    },
  },
};

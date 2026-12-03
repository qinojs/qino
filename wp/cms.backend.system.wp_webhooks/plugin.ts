import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { deliver } from "../wp.webhooks/plugin.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Webhooks", de: "Webhooks" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;

  if (vars.create_hook && typeof vars.url === "string" && vars.url.trim()) {
    await db.table("wp_webhook").insert({
      name: String(vars.name || "Webhook").trim(),
      url: vars.url.trim(),
      events: String(vars.events || "*").trim() || "*",
      secret: String(vars.secret || "").trim(),
      active: true,
      last_status: 0,
      last_error: "",
      last_at: 0,
    });
  }
  if (vars.delete_hook) {
    const id = Number(vars.delete_hook);
    await db.exec`DELETE FROM wp_webhook_log WHERE webhook_id = ${id}`;
    await db.exec`DELETE FROM wp_webhook WHERE id = ${id}`;
  }
  if (vars.ping_hook) {
    const hook = await db.row`SELECT * FROM wp_webhook WHERE id = ${Number(vars.ping_hook)}`;
    if (hook) await deliver(node.app, hook, "ping", { test: true });
  }

  const [hooks, logs] = await Promise.all([
    db.query<Row>`SELECT * FROM wp_webhook ORDER BY id DESC`,
    db.query<Row>`SELECT * FROM wp_webhook_log ORDER BY id DESC LIMIT 50`,
  ]);

  const hookRows = hooks.map((h) => html`<tr>
    <td><b>${h.name}</b><br><small>${h.url}</small>
    <td><code>${h.events}</code>
    <td>${h.last_status || "—"}${h.last_error ? html` <small>(${h.last_error})</small>` : ""}
    <td><form method=post style="display:inline">${node.cms.formFields(node)}<button name=ping_hook value="${h.id}">Ping</button></form>
      <form method=post style="display:inline">${node.cms.formFields(node)}<button name=delete_hook value="${h.id}" class=u2-unstyle>✕</button></form>
  </tr>`);

  const logRows = logs.map((l) => html`<tr>
    <td>#${l.webhook_id}
    <td><code>${l.event}</code>
    <td>${l.status || "—"}
    <td><small>${l.error || "OK"}</small>
  </tr>`);

  return html.async`<div class=wp-split>
    <div class="u2-card -side">
      <div class=-head>${t`New Webhook`}</div>
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Name`} <input name=name required placeholder="Zapier / n8n"></label>
        <label>URL <input type=url name=url required placeholder="https://hooks.example.com/..."></label>
        <label>${t`Events`} <input name=events value="page.*,form_entry.created"></label>
        <label>${t`Secret`} <input name=secret placeholder="HMAC secret"></label>
        <div class=wp-form-actions><button name=create_hook value=1>${t`Create`}</button></div>
      </form>
    </div>

    <div class=-main style="display:grid;gap:1.25rem">
      <div class=u2-card>
        <div class=-head>${t`Webhooks`} (${hooks.length})</div>
        <table class=u2-table>
          <thead><tr><th>${t`Target`}<th>${t`Events`}<th>${t`Last`}<th></tr></thead>
          <tbody>${hookRows}</tbody>
        </table>
      </div>

      <div class=u2-card>
        <div class=-head>${t`Recent Deliveries`}</div>
        <table class=u2-table>
          <thead><tr><th>ID<th>${t`Event`}<th>${t`Status`}<th>${t`Result`}</tr></thead>
          <tbody>${logRows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const total = await app.db.one`SELECT count(*) FROM wp_webhook WHERE active = ${true}`;
  return html.async`<div class=-body><b>${Number(total)}</b> ${app.t`active webhooks`}</div>`;
}

export const cms = { node: { render } };

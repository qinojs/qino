import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { el } from "@qino/qino/u2";

import { deliver, isSafeWebhookUrl } from "../wp.webhooks/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Webhooks", de: "Webhooks" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in(name);
  let notice = "", variant = "success";

  if (vars.create_hook && typeof vars.url === "string" && isSafeWebhookUrl(vars.url.trim())) {
    const label = String(vars.name || "Webhook").trim();
    await db.table("wp_webhook").insert({
      name: label,
      url: vars.url.trim(),
      events: String(vars.events || "*").trim() || "*",
      secret: String(vars.secret || "").trim(),
      active: true,
      last_status: 0,
      last_error: "",
      last_at: 0,
    });
    notice = `Created webhook "${label}".`;
  } else if (vars.create_hook) {
    notice = "This URL is not allowed.";
    variant = "error";
  }
  if (vars.toggle_hook) {
    const id = Number(vars.toggle_hook);
    const cur = await db.row`SELECT active FROM wp_webhook WHERE id = ${id}`;
    if (cur) {
      await db.table("wp_webhook").update(id, { active: !cur.active });
      notice = cur.active ? `Paused webhook #${id}.` : `Activated webhook #${id}.`;
    }
  }
  if (vars.delete_hook) {
    const id = Number(vars.delete_hook);
    await db.table("wp_webhook").delete(id); // cascades to wp_webhook_log
    notice = `Deleted webhook #${id}.`;
  }
  if (vars.clear_logs) {
    await db.exec`DELETE FROM wp_webhook_log`;
    notice = "Cleared webhook delivery log.";
  }
  if (vars.ping_hook) {
    const hook = await db.row`SELECT * FROM wp_webhook WHERE id = ${Number(vars.ping_hook)}`;
    if (hook) {
      await deliver(node.app, hook, "ping", { test: true });
      notice = `Sent test ping to "${hook.name}".`;
    }
  }

  const [hooks, logs] = await Promise.all([
    db.query`SELECT * FROM wp_webhook ORDER BY id DESC`,
    db.query`SELECT * FROM wp_webhook_log ORDER BY id DESC LIMIT 50`,
  ]);

  const hookRows = hooks.map((h) => {
    const status = Number(h.last_status || 0);
    return html`<tr>
      <td>
        <b>${h.name}</b> ${h.active ? html`<small class=u2-badge style="--color:var(--green)">Active</small>` : html`<small class=u2-badge style="--color:var(--gray)">Paused</small>`}
        <br><small>${h.url}</small>
      <td><code>${h.events}</code>
      <td>
        ${status ? html`<small class=u2-badge style="--color:var(--${status >= 200 && status < 300 ? "green" : "red"})">${status}</small>` : "—"}
        ${h.last_at ? html` <small>${el.time(h.last_at, { narrow: true })}</small>` : ""}
        ${h.last_error ? html`<br><small>${h.last_error}</small>` : ""}
      <td style="white-space:nowrap">
        <form method=post style="display:inline-flex;gap:.35rem;align-items:center">${node.cms.formFields(node)}
          <button name=ping_hook value="${h.id}">Ping</button>
          <button name=toggle_hook value="${h.id}" class=u2-unstyle>${h.active ? "Pause" : "Resume"}</button>
          <button name=delete_hook value="${h.id}" class="u2-unstyle -danger" aria-label=Delete>×</button>
        </form>
    </tr>`;
  });

  const logRows = logs.map((l) => {
    const st = Number(l.status || 0);
    return html`<tr>
      <td>#${l.webhook_id}
      <td><code>${l.event}</code>
      <td><small class=u2-badge style="--color:var(--${st >= 200 && st < 300 ? "green" : "red"})">${st || "ERR"}</small>
      <td><small>${l.error || "OK"}</small>
    </tr>`;
  });

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -side">
      <div class=-head>${t`New Webhook`}</div>
      ${notice ? html`<u2-alert open variant=${variant}>${notice}</u2-alert>` : ""}
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Name`} <input name=name required placeholder="Zapier / n8n"></label>
        <label>URL <input type=url name=url required placeholder="https://hooks.example.com/..."></label>
        <label>${t`Events`} <input name=events value="page.*,form_entry.created"></label>
        <label>${t`Secret`} <input name=secret placeholder="HMAC secret"></label>
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=create_hook value=1>${t`Create`}</button></div>
      </form>
    </div>

    <div class=-main style="display:grid;gap:1.25rem">
      <div class=u2-card>
        <div class=-head>${t`Webhooks`} (${hooks.length})</div>
        <table class=u2-table>
          <thead><tr><th>${t`Target`}<th>${t`Events`}<th>${t`Last Delivery`}<th></tr></thead>
          <tbody>${hookRows}</tbody>
        </table>
      </div>

      <div class=u2-card>
        <div class=-head style="display:flex">
          <span>${t`Recent Deliveries`} (${logs.length})</span>
          ${logs.length ? html.async`<form method=post>${node.cms.formFields(node)}<button name=clear_logs value=1>${t`Clear Log`}</button></form>` : ""}
        </div>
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

export const cms = { node: { access: 1, render } };

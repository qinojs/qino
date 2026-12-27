import { errMsg, getCtx, html, requireStepUp, safeEqual } from "@qino/qino";
import { drop, stored } from "@qino/qino/auth";
import { confirm, enrol, verify } from "@qino/qino/auth.totp";
import { backend } from "@qino/qino/cms.backend";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export const cms = { node: { access: 1, js: ["pub/main.js"], render, api } };

export async function install({ app }: { app: App }): Promise<void> {
  await backend.takeOver(app, "cms.backend.superuser.auth.totp", name);
  await backend.install(app, name, { en: "Authenticator app", de: "Authenticator-App" });
}

/** What the posted form asked for, and what came of it — the message shown above the cards. */
async function act(ctx: Ctx) {
  const body = ctx.req.body;
  if (!body || !safeEqual(body.csrfToken, ctx.csrfToken)) return { note: "" };
  try {
    if ("start" in body) return { note: "Scan the code, then confirm with what the app shows.", started: enrol(ctx) };
    if ("confirm" in body) {
      await confirm(ctx, String(body.code ?? ""), String(body.label ?? ""));
      return { note: "Set up. The app can prove it is you from now on." };
    }
    if ("test" in body) {
      return { note: await verify(ctx, String(body.code ?? "")) ? "Correct — a fresh proof is now in your session." : "Correct, but it counted for nothing here." };
    }
  } catch (e) {
    return { note: errMsg(e) };
  }
  return { note: "" };
}

/** Removing someone's authenticator app weakens their account, so it asks for a fresh proof (step-up). */
async function api(node: Node, vars: Record<string, unknown>) {
  const id = Number(vars.forget);
  if (!id) return null;
  await requireStepUp(getCtx());
  await drop(node.app, Number(vars.usr_id), "totp", id);
  return { ok: true };
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { note, started } = await act(ctx);
  const mine = ctx.userId ? await stored(ctx.app, ctx.userId, "totp") : [];
  const all = await node.app.db.query`
    SELECT f.id, f.usr_id, f.label, f.created, f.last_used, u.username
    FROM usr_auth_factor f LEFT JOIN usr u ON u.id = f.usr_id
    WHERE f.type = ${"totp"} ORDER BY f.created DESC LIMIT 500`;

  const rows = all.map((r) => html`<tr>
    <td>${r.username ?? `#${r.usr_id}`}
    <td>${r.label || "—"}
    <td>${u2.el.time(r.created)}
    <td>${u2.el.time(r.last_used)}
    <td><form data-forget=${r.id} data-usr=${r.usr_id}>
      <button class=u2-unstyle aria-label=Remove u2-confirm="Remove this authenticator app?"><u2-ico icon=delete>✕</u2-ico></button>
    </form>`);

  const setup = started
    ? html`<form method=post>
        <input type=hidden name=csrfToken value="${ctx.csrfToken}">
        <u2-qrcode>${started.uri}</u2-qrcode>
        <p>Or type the secret by hand: <code>${started.secret}</code>
        <p><input name=label placeholder="What is this device called?">
        <p><input name=code inputmode=numeric autocomplete=off placeholder="6-digit code" required>
        <button name=confirm value=1>Confirm</button>
      </form>`
    : html`<form method=post>
        <input type=hidden name=csrfToken value="${ctx.csrfToken}">
        <button name=start value=1>Set up an authenticator app</button>
      </form>`;

  return html`<div class=u2-flex>
${note ? html`<div class=u2-card style="flex:1 1 100%"><div>${note}</div></div>` : ""}
<div class=u2-card style="flex:1 1 20rem">
  <div class=-head>Yours (${mine.length})</div>
  <div>${setup}</div>
  <div>
    <form method=post>
      <input type=hidden name=csrfToken value="${ctx.csrfToken}">
      <input name=code inputmode=numeric autocomplete=off placeholder="Try a code" required>
      <button name=test value=1>Check</button>
    </form>
  </div>
</div>
<div class=u2-card style="flex:2 1 30rem">
  <div class=-head>Everyone's authenticator apps (${all.length})</div>
  <div style="overflow:auto; padding:0">
    <table class=u2-table>
      <thead><tr>
        <th>User
        <th>Name
        <th>Set up
        <th>Last used
        <th width=60>
      <tbody>${rows.length ? html.join(rows, "\n") : html`<tr><td colspan=5>Nobody has set one up yet.`}
    </table>
  </div>
</div>
</div>`;
}

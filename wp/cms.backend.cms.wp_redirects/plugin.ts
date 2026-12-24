import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { el } from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Redirects & 404", de: "Weiterleitungen & 404" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

/** A path or a web address, no other scheme. */
const isTarget = (target: string) => !/^[a-z][a-z0-9+.-]*:/i.test(target) || /^https?:/i.test(target);

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in(name);

  if (vars.add_rule && typeof vars.pattern === "string" && vars.pattern.trim() && isTarget(String(vars.target ?? "").trim())) {
    const status = [301, 302, 307, 308, 410].includes(Number(vars.status)) ? Number(vars.status) : 301;
    await db.table("wp_redirect_rule").insert({
      pattern: vars.pattern.trim().replace(/^\/+/, ""),
      target: String(vars.target ?? "").trim(),
      status,
      is_regex: !!vars.is_regex,
      active: true,
      hits: 0,
      created: unixTime(),
    });
  }
  if (vars.delete_rule) await db.table("wp_redirect_rule").delete(Number(vars.delete_rule));
  if (vars.delete_404) await db.exec`DELETE FROM wp_404_log WHERE id = ${Number(vars.delete_404)}`;
  if (vars.clear_404) await db.exec`DELETE FROM wp_404_log`;
  if (vars.promote_id && typeof vars.promote_target === "string") {
    const target = vars.promote_target.trim();
    const path = target && isTarget(target)
      ? await db.one`SELECT path FROM wp_404_log WHERE id = ${Number(vars.promote_id)}`
      : undefined;
    if (path) {
      await db.table("page_redirect").ensure({ request: String(path), redirect: target });
      await db.exec`DELETE FROM wp_404_log WHERE id = ${Number(vars.promote_id)}`;
    }
  }

  const [rules, logs] = await Promise.all([
    db.query`SELECT * FROM wp_redirect_rule ORDER BY id DESC`,
    db.query`SELECT * FROM wp_404_log ORDER BY hits DESC, last_seen DESC LIMIT 100`,
  ]);

  const ruleRows = rules.map((r) => html`<tr>
    <td><code>${r.pattern}</code>${r.is_regex ? html` <small>(regex)</small>` : ""}
    <td>${r.target || "—"}
    <td><small class=u2-badge style="--color:var(--${Number(r.status) === 410 ? "red" : "green"})">${r.status}</small>
    <td>${r.hits}
    <td><form method=post>${node.cms.formFields(node)}<button name=delete_rule value="${r.id}" class="u2-unstyle -danger" title="Delete rule">×</button></form>
  </tr>`);

  const logRows = logs.map((l) => html`<tr>
    <td><code>${l.path}</code><br><small>${l.last_seen ? el.time(l.last_seen, { narrow: true }) : ""}${l.referer ? ` · ${l.referer}` : ""}</small>
    <td>${l.hits}
    <td><form method=post style="display:flex;gap:.35rem;align-items:center">${node.cms.formFields(node)}
      <input type=hidden name=promote_id value="${l.id}">
      <input type=qgcms-page name=promote_target size=20 placeholder="/target-url" required>
      <button>301</button>
    </form>
    <td><form method=post>${node.cms.formFields(node)}<button name=delete_404 value="${l.id}" class="u2-unstyle -danger" title="Dismiss 404">×</button></form>
  </tr>`);

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -side">
      <div class=-head>${t`New Redirect Rule`}</div>
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Pattern`} <input name=pattern required placeholder="old/*"></label>
        <label>${t`Target`} <input name=target placeholder="new/$1"></label>
        <label>${t`Status`} <select name=status><option value=301>301 Permanent</option><option value=302>302 Temporary</option><option value=307>307 Temporary</option><option value=308>308 Permanent</option><option value=410>410 Gone</option></select></label>
        <label style="display:flex;gap:.4rem;align-items:center"><input type=checkbox name=is_regex value=1> ${t`Regular Expression`}</label>
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center"><button name=add_rule value=1>${t`Add Rule`}</button></div>
      </form>
    </div>

    <div class=-main style="display:grid;gap:1.25rem">
      <div class=u2-card>
        <div class=-head>${t`Redirect Rules`} (${rules.length})</div>
        <table class=u2-table>
          <thead><tr><th>${t`Pattern`}<th>${t`Target`}<th>${t`Status`}<th>${t`Hits`}<th></tr></thead>
          <tbody>${ruleRows}</tbody>
        </table>
      </div>

      <div class=u2-card>
        <div class=-head style="display:flex">
          <span>${t`404 Error Log`} (${logs.length})</span>
          <form method=post>${node.cms.formFields(node)}<button name=clear_404 value=1>${t`Clear Log`}</button></form>
        </div>
        <table class=u2-table>
          <thead><tr><th>${t`Path & Last Seen`}<th>${t`Hits`}<th>${t`Create 301 Redirect`}<th></tr></thead>
          <tbody>${logRows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [rules, errors] = await Promise.all([
    app.db.one`SELECT count(*) FROM wp_redirect_rule WHERE active = ${true}`,
    app.db.one`SELECT count(*) FROM wp_404_log`,
  ]);
  return html.async`<div class=-body><b>${Number(rules)}</b> ${app.t`rules`}, <b>${Number(errors)}</b> 404s</div>`;
}

export const cms = { node: { access: 1, render } };

import { html, getCtx, moduleIcon, sql } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { ADMIN, WRITE, cms as cmsOf, describeChange } from "@qino/qino/cms";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

type T = ReturnType<App["t"]["in"]>;

export async function install({ app }: { app: App }) {
  await backend.install(app, name, { en: "Modules", de: "Module" });
}

/** Short type badge from the module name. */
const modType = (n: string) => n.match(/^cms\.(cont|layout|backend)\b/)?.[1] ?? "";

/** Module axis of the current user. */
const modAccess = (app: App, module: string) => cmsOf(app).moduleAccess(module, getCtx().user);

/** The level the module itself gives everyone, 3 if it says nothing; undefined for a missing module. */
const ownAccess = (app: App, module: string): number | undefined => {
  const node = app.modules.get(module)?.plugin.cms?.node;
  return node && (node.access ?? ADMIN);
};

/** A module that can render a node — itself or through its template.html — those are the ones listed here. */
const isContent = (app: App, module: string) => !!app.modules.get(module)?.plugin.cms?.node;
const contentModules = (app: App) => app.modules.linked().map((mod) => mod.name).filter((n) => isContent(app, n)).sort();

/** Names the levels 0-3 in the user's language, after a dot in the CMS's access colour; `own`: in brackets. */
const word = async (labels: Promise<string>[]) => {
  const list = await Promise.all(labels);
  return (v: unknown, own = false) => {
    if (v == null) return "–";
    const label = list[Number(v)] ?? "?";
    return html`<span class="-access-${Number(v)}" aria-hidden=true>⬤</span> ${own ? `(${label})` : label}`;
  };
};
const accessWords = (t: T) => word([t`none`, t`read`, t`edit`, t`admin`]);
// module.cms_access: null = the module's own cms.node.access, 0 = off for everyone, 1-3 = default level (see cms/ACCESS.md)
// the module's own level in brackets, as in cms.backend.cms.accessRules
const stdWords = async (t: T) => {
  const level = await word([t`deny`, t`read`, t`edit`, t`insertable`]);
  return (standard: unknown, own?: number) => standard == null ? level(own, true) : level(standard);
};

export const ctxSettingsSchema = {
  properties: {
    filter: { properties: {
      type: { type: "string", description: "Selected type filter of the module overview."
    }}
  }},
};

/** Usage count and last change per module — the latter via page.log_id_ch, the log row of a node's last change. */
const moduleStats = (app: App) => app.db.query`
  SELECT m.name, m.cms_access,
    (SELECT COUNT(*) FROM page WHERE module = m.name) AS used,
    (SELECT MAX(l.time) FROM page p JOIN log l ON l.id = p.log_id_ch WHERE p.module = m.name) AS changed
  FROM module m`;

/** Modules that nodes name but nothing renders (removed, renamed, failed) — listed so their nodes can be moved. */
const missingModules = async (app: App) => (await app.db.query`
  SELECT p.module AS name, COUNT(*) AS used, MAX(l.time) AS changed
  FROM page p LEFT JOIN log l ON l.id = p.log_id_ch
  GROUP BY p.module`).filter((r) => r.name && !isContent(app, String(r.name)));

async function renderOverview(node: Node, ctx: Ctx) {
  const app = node.app, t = app.t.in(name);
  const u = ctx.req.url.toURL();

  const [mods, missing] = (await Promise.all([moduleStats(app), missingModules(app)]))
    .map((rows) => new Map(rows.map((r) => [String(r.name), r])));
  const [lMissing, stdWord] = await Promise.all([t`missing`, stdWords(t)]);

  const selType = ctx.settings[name].filter.type() ?? "";
  const types = new Set<string>();
  const trs = [];
  let total = 0;
  for (const modName of [...[...missing.keys()].sort(), ...contentModules(app)]) {
    const mod = mods.get(modName), absent = missing.get(modName);
    const row = absent ?? mod;
    if (!row) continue;
    total++;
    const type = modType(modName);
    types.add(type);
    u.searchParams.set("mod", modName);
    const icon = moduleIcon(app.modules.get(modName));
    const acc = mod?.cms_access, own = ownAccess(app, modName);
    trs.push(html`<tr data-type="${type}" u2-href>
      <td style="padding-right:0">${absent ? html`<u2-ico icon=warning title="${lMissing}" style="color:var(--red)">⚠</u2-ico>`
        : icon ? html`<svg style="display:block" width=16 height=16>${icon}</svg>` : ""}
      <td><a href="${u.search}">${modName}</a>${absent ? html` <small>${lMissing}</small>` : ""}
      <td>${type}
      <td style="text-align:right" data-value="${row.used}">${Number(row.used) || ""}
      <td data-value="${acc ?? own}">${stdWord(acc, own)}
      <td data-value="${row.changed ?? 0}">${u2.el.time(row.changed)}`);
  }

  return html.async`
<div class="u2-card -main" style="max-height:90vh; overflow:auto; flex-grow:0">
  <div class=-head>${t`Node render modules`}</div>
  <div class=u2-flex>
    <input type=search data-search placeholder="${t`Search`}…" autofocus>
    <label>${t`Type`}
      <select data-type-filter>
        <option value="">${t`all`}
        ${[...types].sort().map((ty) => html`<option value="${ty}" ${ty === selType ? "selected" : ""}>${ty || "–"}`)}
      </select>
    </label>
  </div>
  <u2-table style="padding:0">
    <table class="u2-table -Sticky">
      <thead><tr>
        <th width=10>
        <th data-sort-handler>${t`Module`}
        <th data-sort-handler>${t`Type`}
        <th data-sort-handler>${t`Used`}
        <th data-sort-handler title="${t`What everyone may do with the module; in brackets: set by the module itself`}">${t`Default access`}
        <th data-sort-handler>${t`Last change`}
      <tbody>${trs}
      <tfoot><tr>
        <td colspan=6>${t`Total`}: ${total}
    </table>
  </u2-table>
</div>`;
}

/** Move nodes to another module — module axis on the target, edit access on every node. */
async function replace(node: Node, vars: Record<string, unknown>) {
  const app = node.app, t = app.t.in(name);
  const target = String(vars.replace ?? "");
  const ids = String(vars.ids ?? "").split(",").map(Number).filter(Boolean);
  if (!target || !ids.length) return "";
  if (!isContent(app, target)) return t`Unknown module`;
  if (await modAccess(app, target) < ADMIN) return t`No access to this module`;

  let done = 0, skipped = 0;
  for (const id of ids) {
    const n = (await node.cms.node(id)).exists();
    if (!n) continue;
    if (await n.access() < WRITE) { skipped++; continue; }
    await n.set("module", target);
    done++;
  }
  return `${await t`Changed`}: ${done}${skipped ? ` · ${await t`skipped`}: ${skipped}` : ""}`;
}

// Change history of the given nodes — same source as cms.backend.cms.history,
// narrowed to this module's nodes. One row per request and node.
async function historyRows(node: Node, ids: number[]) {
  if (!ids.length) return [];
  const t = node.app.t;
  const rows = await node.app.db.query`
    SELECT nc.log_id, nc.node_id, nc.data, l.time, s.usr_id, u.username, u.given_name, u.family_name
      FROM node_changed nc
      JOIN log l ON l.id = nc.log_id
      LEFT JOIN sess s ON l.sess_id = s.id
      LEFT JOIN usr u  ON s.usr_id  = u.id
     WHERE ${sql.in("nc.node_id", ids)}
     ORDER BY nc.id DESC LIMIT 200`.catch(() => []);

  const events = new Map<string, { row: Record<string, unknown>; labels: Set<string> }>();
  for (const r of rows) {
    const key = `${r.log_id}:${r.node_id}`;
    if (!events.has(key) && events.size >= 60) break;
    const ev = events.getOrInsertComputed(key, () => ({ row: r, labels: new Set<string>() }));
    ev.labels.add(await describeChange(r.data, t)); // already HTML-escaped
  }

  const guest = await t`guest`;
  return Promise.all(events.values().map(async ({ row: r, labels }) => {
    const who = r.usr_id ? (`${r.given_name ?? ""} ${r.family_name ?? ""}`.trim() || r.username || "#" + r.usr_id) : guest;
    return html`<tr>
      <td data-value="${r.time}">${u2.el.time(r.time)}
      <td>${who}
      <td class=-where>${await backend.breadcrumb(node, Number(r.node_id))}
      <td>${[...labels].map((l) => html`<div>${html.raw(l)}</div>`)}`;
  }));
}

async function renderDetail(node: Node, ctx: Ctx, modName: string, message: string) {
  const app = node.app, t = app.t.in(name);
  const back = ctx.req.url.toURL();
  back.searchParams.delete("mod");

  const missing = !isContent(app, modName);
  if (missing && !await app.db.one`SELECT 1 FROM page WHERE module = ${modName} LIMIT 1`) {
    return html.async`<div class=u2-card>
      <div class=-head><a href="${back.pathname + back.search}">← ${t`Modules`}</a></div>
      <div>${t`Module`} ${modName} ${t`not found.`}</div>
    </div>`;
  }

  const [access, standard] = await Promise.all([
    modAccess(app, modName),
    app.db.one`SELECT cms_access FROM module WHERE name = ${modName}`,
  ]);

  const LIMIT = 500;
  const rows = await app.db.query`
    SELECT id, type FROM page WHERE module = ${modName} ORDER BY type DESC, id DESC LIMIT ${LIMIT}`;
  const usedTotal = rows.length < LIMIT ? rows.length
    : Number(await app.db.one`SELECT COUNT(*) FROM page WHERE module = ${modName}`);

  const [lCont, lPage, accessWord, stdWord] = await Promise.all([t`content`, t`page`, accessWords(t), stdWords(t)]); // plain html`` does not await
  const visible: number[] = [];
  let editable = 0;
  const trs = await Promise.all(rows.map(async (row) => {
    const n = (await node.cms.node(row.id)).exists();
    if (!n) return;
    const nodeAccess = await n.access();
    if (nodeAccess < 1) return;
    visible.push(n.id);
    if (nodeAccess >= WRITE) editable++;
    return html.async`<tr>
      <td>${nodeAccess >= WRITE ? html`<input type=checkbox data-check value="${n.id}">` : ""}
      <td><a href="${n.url()}">${n.id}</a>
      <td>${row.type === "c" ? lCont : lPage}
      <td class=-where>${backend.breadcrumb(node, n.id)}
      <td data-value="${nodeAccess}">${accessWord(nodeAccess)}`;
  }));

  // Only modules the user may assign (module axis = admin) are swap targets.
  const targets = [];
  for (const m of contentModules(app)) {
    if (m === modName || await modAccess(app, m) < ADMIN) continue;
    targets.push(m);
  }

  const canReplace = access >= ADMIN && editable > 0 && !!targets.length;
  // the code/plugin view of the same module, if that backend page is installed and readable
  const [toUrl, history] = await Promise.all([backend.toModuleUrl(node, "cms.backend.superuser.module"), historyRows(node, visible)]);
  const codeUrl = toUrl({ mod: modName });

  return html.async`<div class="u2-flex cmsBackendCmsModule" data-mod="${modName}">
  <div class=u2-card style="flex:0 0 auto">
    <div class=-head><a href="${back.pathname + back.search}">← ${t`Modules`}</a> ${modName}</div>
    <table class=u2-table>
      <tr><th>${t`Type`}<td>${modType(modName)}${missing ? html.async` <small>${t`missing`}</small>` : ""}
      <tr><th>${t`Used`}<td>${usedTotal}
      <tr><th>${t`Module access`}<td>${accessWord(access)}
      <tr><th>${t`Default access`}<td>${stdWord(standard, ownAccess(app, modName))}
      ${codeUrl ? html.async`<tr><th>${t`Code`}<td><a href="${codeUrl}">cms.backend.superuser.module</a>` : ""}
    </table>
    ${message ? html`<div class=-body><strong>${message}</strong></div>` : ""}
  </div>

  <div class=u2-card style="flex:1 1 31.25rem; max-height:90vh; overflow:auto">
    <div class=-head>${t`Used by`}</div>
    ${canReplace ? html.async`<form data-replace-form>
      <label>${t`Replace with`}
        <u2-combobox><select name=target data-target><option value="">–${targets.map((m) => html`<option value="${m}">${m}`)}</select></u2-combobox>
      </label>
      <button type=button data-replace u2-disableif="!target" u2-confirm="${t`Move the checked nodes to the other module?`}">${t`Replace`}</button>
      <small>${t`only checked, editable nodes`}</small>
    </form>` : ""}
    <u2-table style="padding:0">
      <table class="u2-table -Sticky" style="white-space:nowrap">
        <thead><tr>
          <th><input type=checkbox data-check-all>
          <th data-sort-handler>${t`ID`}
          <th data-sort-handler>${t`Type`}
          <th data-sort-handler>${t`Where`}
          <th data-sort-handler>${t`Node access`}
        <tbody>${trs}
      </table>
    </u2-table>
    ${usedTotal > rows.length ? html.async`<div class=-body><small>${t`showing the first`} ${rows.length}</small></div>` : ""}
  </div>

  ${history.length ? html.async`<div class=u2-card style="flex:1 1 31.25rem; max-height:90vh; overflow:auto">
    <div class=-head>${t`History`}</div>
    <u2-table style="padding:0">
      <table class="u2-table -Sticky">
        <thead><tr>
          <th data-sort-handler>${t`When`}
          <th data-sort-handler>${t`Who`}
          <th data-sort-handler>${t`Where`}
          <th>${t`What`}
        <tbody>${history}
      </table>
    </u2-table>
  </div>` : ""}
</div>`;
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const message = vars.replace ? await replace(node, vars) : "";
  const modName = String(vars.mod ?? ctx.req.query.mod ?? "");
  if (modName) return renderDetail(node, ctx, modName, message);
  return renderOverview(node, ctx);
}

export async function backendDashboardWidget(app: App, page?: Node): Promise<HtmlString> {
  const t = app.t;
  const [stats, { length: missing }, base] = await Promise.all([moduleStats(app), missingModules(app), page?.url() ?? ""]);
  const rows = stats.filter((r) => isContent(app, String(r.name)));
  // detail link of a module list page (this one or cms.backend.superuser.module)
  const link = (r: Record<string, unknown>, extra: HtmlString | string) =>
    html`<div><a href="${backend.toUrl(base, { mod: String(r.name) })}">${r.name}</a> ${extra}</div>`;

  const top = rows.toSorted((a, b) => Number(b.used) - Number(a.used)).slice(0, 7);
  const recent = rows.filter((r) => r.changed).sort((a, b) => Number(b.changed) - Number(a.changed)).slice(0, 3);

  return html.async`<div class=-body>
    <b>${rows.length}</b> ${t`modules`}
    ${missing ? html.async`<br><a href="${base}" style="color:var(--red)"><b>${missing}</b> ${t`not available`}</a>` : ""}
    <br><br><small>${t`Most used`}</small>
    ${top.map((r) => link(r, html`<small>${r.used}</small>`))}
    <br><small>${t`Recently changed`}</small>
    ${recent.map((r) => link(r, html`<small>${u2.el.time(r.changed)}</small>`))}
  </div>`;
}

export const cms = { node: { access: 1, js: ["pub/main.js"], render } };

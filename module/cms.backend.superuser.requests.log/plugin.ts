import { createHash } from "node:crypto";
import { dump } from "@nuxodin/dump";
import { html, getCtx, sql, sqlSearch, uaInfo, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { ipBadges, logLinks, userName } from "@qino/qino/cms.backend.superuser.requests";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { Sql, Ctx, App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const { uniqueColor, ageColor, colored } = backend;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Log", de: "Log" });
}

// render any value via dump.js; parse JSON strings (e.g. stored POST bodies) first
const dumpData = (raw: unknown) => {
  if (raw == null || raw === "") return html`-`;
  let val = raw;
  if (typeof raw === "string") { try { val = JSON.parse(raw); } catch { return html`<pre>${raw}</pre>`; } }
  return html.raw(dump(val));
};

// tables holding a reference to a log row (stamped by core on every write)
function logRefColumns(db: App["db"]): { table: string; col: string }[] {
  const out = [];
  const tables = db.schema.properties as Record<string, { additionalProperties?: { properties?: Record<string, unknown> } }>;
  for (const [table, def] of Object.entries(tables)) {
    const cols = def.additionalProperties?.properties ?? {};
    for (const col of ["log_id", "log_id_ch"]) if (cols[col]) out.push({ table, col });
  }
  return out;
}

// ── list (filterable part) ────────────────────────────────────────────────
// links back to the filtered list (drop id/history_of so render() shows the list, not the detail)
function searchLinks(ctx: Ctx) {
  const url = ctx.req.url.toURL();
  url.searchParams.delete("id");
  url.searchParams.delete("history_of");
  url.searchParams.delete("search");
  const base = url.search ? url.search + "&search=" : "?search=";
  return (value: string) => base + encodeURIComponent(value);
}

async function list(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t, db } = node.app;
  const f = (vars.filter ?? {}) as Record<string, string>;

  const where = [sql`${true}`];
  // "not me": hide everything from my client, my IP or my user (rows without them stay visible)
  if (f.not_me) {
    where.push(sql`(log.client_id IS NULL OR log.client_id != ${ctx.clientId})`);
    where.push(sql`(ip.ip IS NULL OR ip.ip != ${ctx.req.clientIp})`);
    where.push(sql`(usr.id IS NULL OR usr.id != ${ctx.userId})`);
  }
  if (f.loggedin === "yes") where.push(sql.raw("usr.id IS NOT NULL"));
  if (f.loggedin === "no")  where.push(sql.raw("usr.id IS NULL"));
  if (f.to)            where.push(sql`log.time <= ${backend.toUnix(f.to)}`);
  // One indexed search per input type (no OR across joins, that would scan the whole log):
  // "id:n" → log.id, "client:n" → log.client_id, "session:n" → log.sess_id, "user:x" → usr, "ip:x" → log_ip.ip.
  // number → id/client/sess, ip → log_ip.ip (prefix), else → url (fulltext on log_url).
  if (f.search) {
    const s = f.search.trim();
    const url = s.match(/^(url|referer):\s*(.+)$/i);
    const id = s.match(/^id:\s*(\d+)$/i)?.[1];
    const client = s.match(/^client:\s*(\d+)$/i)?.[1];
    const session = s.match(/^session:\s*(\d+)$/i)?.[1];
    const ip = s.match(/^ip:(.+)$/i)?.[1].trim();
    const prefix = ip?.match(/^([\da-f:.]+)\*$/i)?.[1];
    const address = prefix ?? s.replace(/\*$/, "");
    const user = s.match(/^user:(.+)/i)?.[1].trim();
    if (url) {
      const column = url[1].toLowerCase() === "url" ? sql`log.url_id` : sql`log.referer_id`;
      const value = url[2];
      // Only exact URLs can use the log_url hash index. Compare prefixes literally, including % and _.
      let match: Sql;
      if (value.endsWith("*")) {
        const start = value.slice(0, -1);
        match = db.dialect === "mysql" ? sql`LOCATE(${start}, CAST(url AS BINARY)) = 1`
          : db.dialect === "postgres" ? sql`starts_with(url, ${start})`
          : sql`instr(url, ${start}) = 1`;
      } else {
        const hash = createHash("md5").update(value).digest("hex");
        match = sql`hash = ${hash} AND url = ${value}`;
      }
      where.push(sql`${column} IN (SELECT id FROM log_url WHERE ${match})`);
    } else if (id) {
      where.push(sql`log.id = ${Number(id)}`);
    } else if (client) {
      where.push(sql`log.client_id = ${Number(client)}`);
    } else if (session) {
      where.push(sql`log.sess_id = ${Number(session)}`);
    } else if (ip && !prefix) {
      where.push(sql`log.ip_id IN (SELECT id FROM log_ip WHERE ip = ${ip})`);
    } else if (user && /^\d+$/.test(user)) {
      where.push(sql`log.sess_id IN (SELECT id FROM sess WHERE usr_id = ${Number(user)})`);
    } else if (user) {
      // usr is small; sess.usr_id and log.sess_id are indexed, so the log itself is still a seek.
      const u = sqlSearch(user, ["given_name", "family_name", "username", "organization"]);
      where.push(sql`log.sess_id IN (SELECT id FROM sess WHERE usr_id IN (SELECT id FROM usr WHERE ${u.where}))`);
    } else if (/^\d+$/.test(s)) {
      where.push(sql`(log.id = ${Number(s)} OR log.client_id = ${Number(s)} OR log.sess_id = ${Number(s)})`); // same table → index merge
    } else if (prefix || /^\d{1,3}(\.\d{1,3}){0,3}\.?$/.test(address) || /^[\da-f]{0,4}(:[\da-f]{0,4})+$/i.test(address)) {
      // SQLite's default LIKE ignores case and cannot use the binary IP index.
      const match = db.dialect === "sqlite" && !/[a-f]/i.test(address)
        ? sql`ip GLOB ${address + "*"}`
        : sql`ip LIKE ${address + "%"}`;
      where.push(sql`log.ip_id IN (SELECT id FROM log_ip WHERE ${match})`); // prefix → index seek
    } else if (db.dialect === "mysql") {
      where.push(sql`log.url_id IN (SELECT id FROM log_url WHERE MATCH(url) AGAINST (${s + "*"} IN BOOLEAN MODE))`);
    } else {
      where.push(sql`log.url_id IN (SELECT id FROM log_url WHERE ${sqlSearch(s, ["url"]).where})`);
    }
  }

  const rows = await db.query`
    SELECT log.id, log.client_id, log.sess_id, log.time, log.post,
            ip.ip AS ip, url.url AS url, referer.url AS referer,
            usr.id AS usr_id, usr.username, usr.given_name, usr.family_name, ua.user_agent
     FROM log
        LEFT JOIN log_url url        ON log.url_id        = url.id
        LEFT JOIN log_url referer    ON log.referer_id    = referer.id
        LEFT JOIN sess               ON log.sess_id       = sess.id
        LEFT JOIN usr                ON sess.usr_id       = usr.id
        LEFT JOIN log_ip ip          ON log.ip_id         = ip.id
        LEFT JOIN log_user_agent ua  ON log.user_agent_id = ua.id
     WHERE ${sql.join(where, " AND ")}
     ORDER BY log.id DESC LIMIT 1400`.catch(() => []);

  const u = ctx.req.url.toURL();
  const searchLink = searchLinks(ctx);
  const ownHost = ctx.req.url.host;
  const badges = await ipBadges(node.app, rows.map((row) => row.ip));
  const trs = [];
  for (const row of rows) {
    u.searchParams.set("id", String(row.id));
    const own = String(row.client_id) === String(ctx.clientId);
    const client = own
      ? html`<small class=u2-badge>${row.client_id}</small>`
      : colored(row.client_id);
    const info = uaInfo(row.user_agent ?? "");
    // referer is red only when it comes from another host (compare origins, not paths)
    const foreignRef = !!row.referer && URL.parse(row.referer)?.host !== ownHost;
    const post = row.post ? (row.post.length >= 2000 ? "(too big)" : row.post) : "";
    trs.push(html`
<tr u2-href>
    <td style="white-space:nowrap"><a href="${u.search}" style="color:${ageColor(row.time)}">${u2.el.time(row.time)}</a>
    <td>
        <div class=-url>${row.url}</div>
        <small class=-url${foreignRef ? html.raw(' style="color:var(--red)"') : ""}>${row.referer}</small>
    <td style="text-align:center; white-space:nowrap">
        ${row.client_id != null ? html`<a href="${searchLink("client:" + row.client_id)}">${client}</a>` : "-"}<br>
        <small style="color:${uniqueColor(info.browser)}">${info.browser} ${info.version}</small>
        ${info.bot ? html`<br><small class=u2-badge>bot</small>` : ""}
    <td>${row.usr_id ? html`<a href="${searchLink("user:" + row.usr_id)}" style="color:${uniqueColor(row.usr_id)}">${row.given_name} ${row.family_name}<br><small>${row.username}</small></a>` : html`<small>guest</small>`}
    <td style="color:${uniqueColor(row.ip)}; white-space:nowrap">${row.ip ? html`<a href="${searchLink("ip:" + row.ip)}" style="color:inherit">${row.ip}</a>` : "-"}${badges(row.ip)}
    <td>${post ? html`<pre style="max-width:25rem; max-height:6rem; overflow:auto">${post}</pre>` : "-"}
    <td>${row.id}`);
  }

  // returns only the table's inner content — the <table cms-part=list> wrapper lives in render()
  return html.async`
<thead><tr style="vertical-align:top">
    <th>${t`Time`}
    <th>${t`Url / Referer`}
    <th>${t`Client`}
    <th>${t`User`}
    <th>${t`IP`}
    <th>${t`POST`}
    <th>ID
<tbody style="vertical-align:top">${trs.length ? trs : html.async`<tr><td colspan=7>${t`No entries`}`}`;
}

// ── stats + maintenance ─────────────────────────────────────────────────────
async function tableStats(node: Node) {
  const db = node.app.db;
  if (db.dialect === "mysql") {
    const r = await db.row`
      SELECT TABLE_ROWS AS row_count, round((data_length + index_length) / 1024 / 1024, 2) AS mb
       FROM information_schema.TABLES WHERE table_schema = DATABASE() AND TABLE_NAME = 'log'`.catch(() => undefined);
    if (r) return { rows: Number(r.row_count) || 0, mb: r.mb == null ? null : Number(r.mb) };
  }
  const rows = Number(await db.one`SELECT count(*) FROM log`.catch(() => 0)) || 0;
  return { rows, mb: null };
}

async function runTool(node: Node, doName: string, data: Record<string, unknown>) {
  const { t, db } = node.app;
  const before = Number(data.before) || 0;
  const limit = Number(data.limit) || 0;
  const t0 = performance.now();
  let msg = "";

  if (doName === "clean_items") {
    const cond = [sql`${true}`];
    if (before) cond.push(sql`time < ${before}`);
    // referenced entries are always kept
    const refs = logRefColumns(db);
    if (refs.length) {
      const union = sql.join(refs.map((r) => sql`SELECT ${sql.id(r.col)} AS id FROM ${sql.id(r.table)} WHERE ${sql.id(r.col)} IS NOT NULL`), " UNION ");
      cond.push(sql`log.id NOT IN (${union})`);
    }
    const inner = sql`SELECT id FROM log WHERE ${sql.join(cond, " AND ")} ORDER BY id DESC${limit ? sql` LIMIT ${limit}` : sql``}`;
    const r = await db.exec`DELETE FROM log WHERE id IN (SELECT id FROM (${inner}) x)`;
    msg = `${r.affectedRows} ${await t`entries processed`}`;
  } else if (doName === "optimize") {
    if (db.dialect === "mysql") { await db.exec`OPTIMIZE TABLE log`; msg = await t`Table optimized`; }
    else if (db.dialect === "sqlite") { await db.exec`VACUUM`; msg = await t`Database optimized`; }
    else msg = await t`Not supported for this database`;
  }
  return html`${msg}<br><small>${((performance.now() - t0) / 1000).toFixed(2)} sec.</small>`;
}

// ── render ──────────────────────────────────────────────────────────────────
async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const id = backend.id(ctx.req.url.toURL());
  if (id) return renderDetail(node, ctx, id);
  const { t } = node.app;

  const message = vars.do ? await runTool(node, String(vars.do), (vars.data ?? {}) as Record<string, unknown>) : "";
  const stats = await tableStats(node);
  const int = (n: number) => n.toLocaleString("de-CH");

  const DAY = 86400;
  const now = unixTime();
  const ages = [
    [now - DAY * 366 * 5, await t`older than 5 years`],
    [now - DAY * 366, await t`older than 1 year`],
    [now - DAY * 183, await t`older than 6 months`],
    [now - DAY * 31, await t`older than 1 month`],
    [now - DAY * 7, await t`older than 1 week`],
    ["", await t`all`],
  ] as const;
  const ageOptions = (sel: number) =>
    ages.map((a, i) => html`<option value="${a[0]}"${i === sel ? " selected" : ""}>${a[1]}`);

  // ?search= prefills the box (used by the detail page's client/session/ip links)
  const initSearch = ctx.req.query.search ?? "";
  const initialList = list(node, { ctx, vars: { filter: { search: initSearch } } });

  // Single root element — the CMS injects qcms-id/qcms-mod into the first tag.
  // Keep the form inside it so the client can find it with querySelector.
  return html.async`<div class=u2-flex>
    <div class=u2-card style="flex:1 1 100%">
        <div class=-head>${t`Filter`}</div>
        <div>
            <form data-filter class=u2-flex style="gap:.5em 1em; align-items:end">
                <label>${t`Search`}<br><input name=search value="${initSearch}" placeholder="${t`URL, IP, ID, id:n, client:n, session:n, ip:x, user:name, url:x, referer:x, * for prefixes`}"></label>
                <label>${t`Logged in`}<br><select name=loggedin><option value=""><option value=yes>${t`yes`}<option value=no>${t`no`}</select></label>
                <label>${t`to`}<br><input type=datetime-local name=to></label>
                <label><input type=checkbox name=not_me value=1> ${t`not me`}</label>
            </form>
        </div>
    </div>

    <div class=u2-card style="flex:0 0 auto; max-height:88vh; overflow:auto">
        <div class=-head>${t`Tools`}</div>
        <div style="flex-grow:0">
            ${message ? html`<p>${message}</p><hr>` : ""}
            <table class=u2-table>
                <tr><td>${t`Entries`}<td style="text-align:right">${int(stats.rows)}
                ${stats.mb == null ? "" : html.async`<tr><td>${t`Size`}<td style="text-align:right">${int(stats.mb)} MB`}
            </table>
            <hr>
            <form data-tool=clean_items>
                <b>${t`Delete entries`}</b><br>
                <select name=before>${ageOptions(4)}</select><br>
                <button style="width:100%" u2-confirm>${t`Delete entries`}</button>
            </form>
            <hr>
            <button data-reload='{"do":"optimize"}'>${t`Optimize table`}</button>
        </div>
    </div>

    <div class=u2-card style="flex:1 1 60rem; max-height:88vh; overflow:auto">
        <div class=-head>Log</div>
        <table class=u2-table cms-part=list>${initialList}</table>
    </div>
</div>`;
}

// ── detail ──────────────────────────────────────────────────────────────────
async function renderDetail(node: Node, ctx: Ctx, id: number) {
  const { t, db } = node.app;
  const log = await db.row`
    SELECT log.*, url.url AS url, referer.url AS referer, ip.ip AS ip, ua.user_agent AS user_agent
     FROM log
        LEFT JOIN log_url url       ON log.url_id        = url.id
        LEFT JOIN log_url referer   ON log.referer_id    = referer.id
        LEFT JOIN log_ip ip         ON log.ip_id         = ip.id
        LEFT JOIN log_user_agent ua ON log.user_agent_id = ua.id
     WHERE log.id = ${id}`;
  if (!log) return html`<div>${await t`Not found.`}</div>`;
  const badges = await ipBadges(node.app, [log.ip]);

  const sess = log.sess_id ? await db.row`SELECT * FROM sess WHERE id = ${log.sess_id}` : null;
  const usr = sess?.usr_id ? await db.row`SELECT * FROM usr WHERE id = ${sess.usr_id}` : null;
  const info = uaInfo(log.user_agent ?? "");

  // relations: rows in other tables referencing this log entry
  const relationTrs = (await Promise.all(logRefColumns(db).map(async ({ table, col }) => {
    const refRows = await db.query`SELECT * FROM ${sql.id(table)} WHERE ${sql.id(col)} = ${id}`.catch(() => []);
    return refRows.length ? html`<tr>
      <td>${table}
      <td>${col}
      <td><div style="max-width:50rem; max-height:30rem; overflow:auto">${html.raw(dump(refRows))}</div>` : "";
  }))).filter(Boolean);

  // history of session / client / ip
  const historyOf = ctx.req.query.history_of ?? "sess";
  let hWhere: Sql | null = null;
  if (historyOf === "client" && log.client_id) hWhere = sql`log.client_id = ${log.client_id}`;
  else if (historyOf === "ip" && log.ip_id) hWhere = sql`log.ip_id = ${log.ip_id}`;
  else if (log.sess_id) hWhere = sql`log.sess_id = ${log.sess_id}`;

  const historyTrs = [];
  if (hWhere) {
    const logs = await db.query`
      SELECT log.id, log.time, log.post, url.url AS url, referer.url AS referer
       FROM log
          LEFT JOIN log_url url     ON log.url_id     = url.id
          LEFT JOIN log_url referer ON log.referer_id = referer.id
       WHERE ${hWhere} AND log.id <= ${id} ORDER BY log.id DESC LIMIT 100`.catch(() => []);
    const u = ctx.req.url.toURL();
    for (const item of logs) {
      u.searchParams.set("id", String(item.id));
      historyTrs.push(html`<tr u2-href${item.id === id ? " aria-current=true" : ""}>
        <td style="white-space:nowrap"><a href="${u.search}" style="color:${ageColor(item.time)}">${u2.el.time(item.time)}</a><br><small>${item.id}</small>
        <td>${backend.link(item.url)}<br><small>${item.referer}</small>
        <td>${item.post ? html`<pre style="max-width:30rem; max-height:8rem; overflow:auto">${item.post}</pre>` : "-"}`);
    }
  }
  const hu = ctx.req.url.toURL(); hu.searchParams.set("id", String(id));
  const histLink = (h: string, label: string) => { hu.searchParams.set("history_of", h); return html`<a href="${hu.search}">${label}</a>`; };

  const searchLink = searchLinks(ctx);

  // the client column points at the client detail page; without that module the filtered list has to do
  const clientUrl = await backend.toModuleUrl(node, "cms.backend.superuser.requests.clients");
  const session = await t`Session`, client = await t`Client`;

  return html.async`
<div class=u2-flex>
    <div class=u2-card style="flex:0 0 auto; overflow:auto">
        <div class=-head>Log ${id}</div>
        <table class=u2-table>
            <tr>
              <th>${t`Request`}
              <td>${backend.link(log.url)}<br>
                  <small>Referer ${backend.link(log.referer)}</small>
            <tr>
              <th>${t`Browser`}
              <td>${info.browser} ${info.version} ${info.bot ? html`<small class=u2-badge>bot</small>` : ""}
                  <br><small>${log.user_agent}</small>
            <tr><th>${t`Time`}<td style="color:${ageColor(log.time)}">${u2.el.time(log.time)}
            <tr>
              <th style="color:${uniqueColor(log.ip)}">${t`IP`}
              <td>${log.ip ? html`<a href="${searchLink("ip:" + log.ip)}">${log.ip}</a>` : "-"}${badges(log.ip)}
            <tr>
              <th>${t`Client`}
              <td>${log.client_id != null ? html`<a href="${clientUrl({ id: log.client_id }) || searchLink("client:" + log.client_id)}" style="color:${uniqueColor(log.client_id)}">${log.client_id}</a>` : "-"}
            <tr><th>${t`Session`}<td>${log.sess_id != null ? html`<a href="${searchLink("session:" + log.sess_id)}">${log.sess_id}</a>` : "-"}
            <tr>
              <th>${t`User`}
              <td>${usr ? html`<a href="${searchLink("user:" + usr.id)}">${usr.given_name} ${usr.family_name}</a> <small>#${usr.id}</small>
                  <br><small>${usr.username}</small>` : "guest"}
            <tr><th>POST<td><div style="max-width:40rem; max-height:30rem; overflow:auto">${dumpData(log.post)}</div>
        </table>
    </div>

    <div class=u2-card style="flex:0 0 auto; overflow:auto">
        <div class=-head>${t`Relations`}</div>
        <table class=u2-table><tbody style="vertical-align:top">${relationTrs.length ? relationTrs : html.async`<tr><td>${t`No entries`}`}</table>
    </div>

    <div class=u2-card style="flex:1 1 40rem; max-height:88vh; overflow:auto">
        <div class=-head>${t`History`}</div>
        <div class=-body style="flex-grow:0">${t`History of:`}
            ${histLink("sess", session)} | ${histLink("client", client)} | ${histLink("ip", "IP")}</div>
        <table class=u2-table><tbody style="vertical-align:top">${historyTrs}</table>
    </div>
</div>`;
}

// latest requests of other clients, newest first
export async function backendDashboardWidget(app: App, page?: Node): Promise<HtmlString> {
  const own = getCtx().clientId;
  const [rows, pageUrl] = await Promise.all([
    app.db.query`
      SELECT log.id, log.time, url.url AS url, ip.ip, ua.user_agent, usr.id AS usr_id, usr.username, usr.given_name, usr.family_name
       FROM log
          LEFT JOIN log_url url       ON log.url_id        = url.id
          LEFT JOIN log_ip ip         ON log.ip_id         = ip.id
          LEFT JOIN log_user_agent ua ON log.user_agent_id = ua.id
          LEFT JOIN sess              ON log.sess_id       = sess.id
          LEFT JOIN usr               ON sess.usr_id       = usr.id
       WHERE log.client_id IS NULL OR log.client_id != ${own}
       ORDER BY log.id DESC LIMIT 35`.catch(() => []),
    page?.url() ?? "",
  ]);
  if (!rows.length) return html``;
  const badges = await ipBadges(app, rows.map((row) => row.ip));
  const link = logLinks(pageUrl);
  const href = (id: unknown) => backend.toUrl(pageUrl, { id });
  return html`<div style="overflow:auto; padding:0"><table class=u2-table>${rows.map((row) => {
    const info = uaInfo(row.user_agent ?? "");
    return html`<tr u2-href>
    <td style="white-space:nowrap"><a href="${href(row.id)}" style="color:${ageColor(row.time)}">${u2.el.time(row.time, { narrow: true })}</a>
    <td><small style="word-break:break-all">${link("url", row.url)}</small>
    <td style="white-space:nowrap"><small style="color:${uniqueColor(info.browser)}">${info.bot ? "bot" : info.browser}</small>
    <td style="white-space:nowrap"><small style="color:${uniqueColor(row.ip)}">${link("ip", row.ip)}</small>${badges(row.ip)}
    <td style="white-space:nowrap">${row.usr_id ? html`<small style="color:${uniqueColor(row.usr_id)}">${link("user", row.usr_id, userName(row))}</small>` : ""}`;
  })}</table></div>`;
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    parts: { list },
  },
};

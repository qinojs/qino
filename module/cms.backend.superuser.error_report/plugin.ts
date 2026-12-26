import { html, sql, sqlSearch } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { ipBadges } from "@qino/qino/cms.backend.superuser.requests";
import * as u2 from "@qino/qino/u2";
import { editorUrl } from "@qino/qino/fileEditor";

import type { Sql, Ctx, App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, "cms.backend.superuser.error_report", { en: "Errors", de: "Fehler" });
}

/** Reports come from the browser, so the stored column is not to be trusted as valid JSON. */
function backtraceOf(raw: unknown) {
  try {
    const bt = raw ? JSON.parse(String(raw)) : [];
    return Array.isArray(bt) ? bt.filter((i) => i && typeof i === "object") : [];
  } catch { return []; }
}

function makeFileHelper(ctx: Ctx) {
  /** Local fs path for a report/backtrace file; `file:` URLs only within the app root policy. */
  function localPath(file: string) {
    if (typeof file !== "string") return null;
    if (!file.startsWith("file:")) return ctx.urlToLocalPath(file);
    try {
      const path = new URL(file).pathname;
      ctx.app.assertAllowedPath(path);
      return path;
    } catch { return null; }
  }
  /** undefined for files that are not local app files — no link, no editor grant. */
  function editorLink(file: string, line: unknown, col: unknown) {
    const path = localPath(file);
    return path ? editorUrl(path, { line, col }) : undefined;
  }
  function fileDisplay(file: string) {
    const path = localPath(file);
    if (!path) return file;
    for (const mod of ctx.app.modules.all().values()) {
      if (mod.dir && path.startsWith(mod.dir)) return "m/" + mod.name + "/" + path.slice(mod.dir.length);
    }
    const mIdx = path.lastIndexOf("/m/");
    return mIdx >= 0 ? path.slice(mIdx + 1) : path;
  }
  return { editorLink, fileDisplay };
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, any> }) {
  const { t, db } = node.app;
  const self = await (await node.page()).url();
  const get = ctx.req.query;

  if (vars.delete) {
    const where = db.table("m_error_report").valuesToFragment(vars.delete);
    if (where.parts.length) await db.exec`DELETE FROM m_error_report WHERE ${where}`;
  }
  if (vars.deleteGroup) await db.exec`DELETE FROM m_error_report WHERE ${groupWhere(db, vars.deleteGroup)}`;
  if (vars.deleteMatching) {
    await db.exec`DELETE FROM m_error_report WHERE ${filterWhere(db, vars.deleteMatching)}`;
  }

  if (get.id) return renderDetail(node, ctx, Number(get.id));
  if (get.show === "entries") return renderEntryList(node, ctx, get);

  const [sources, prios] = await Promise.all([
    db.col<string>`SELECT DISTINCT source FROM m_error_report ORDER BY source`,
    db.col<string>`SELECT DISTINCT prio FROM m_error_report ORDER BY prio`,
  ]);
  const opts    = (vals: string[], cur: string) => vals.map(v => html`<option ${v === cur ? "selected" : ""}>${v}</option>`);
  const ranges = [["", t`all time`], ["1", t`last 24h`], ["7", t`last 7 days`], ["30", t`last 30 days`]] as const;
  const range  = get.range ?? "30"; // default window keeps the group scan off the full table

  const filterForm = html.async`
  <form action="${self}">${backend.toFields(self)}
    <input type=search name=search value="${get.search}" placeholder="${t`message, /path, IP or id`}"
      title="${t`Words search the message, a path (with /) the file, an IP address or a numeric id match exactly`}">
    <select name=source>
      <option value="">${t`All sources`}</option>${opts(sources, get.source ?? "")}
    </select>
    <select name=prio>
      <option value="">${t`All priorities`}</option>${opts(prios, get.prio ?? "")}
    </select>
    <select name=range>
      ${ranges.map(([v, l]) => html.async`<option value="${v}" ${v === range ? "selected" : ""}>${l}</option>`)}
    </select>
    <select name=order>
      <option value=max_id>${t`sort by date`}</option>
      <option value=num_ip ${get.order === "num_ip" ? "selected" : ""}>${t`sort by number of IPs`}</option>
    </select>
  </form>`;

  return html.async`
<div class=u2-card>
  <div class=-head>${t`Errors`}</div>
  <div>
    ${filterForm}
    <div>
      <button data-delete-matching u2-confirm="${t`Really delete all matching entries?`}">${t`Delete matching`}</button>
    </div>
  </div>
  <div cms-part=list style="overflow:auto; max-height:80vh; padding:0; border-top:.4rem solid var(--cms-dark)">${list(node, { ctx, vars: { ...get, range } })}</div>
</div>`;
}

// WHERE for one error group (source/file/line/col). Missing values arrive as "null" or ""; "" means
// NULL on numeric columns.
function groupWhere(db: App["db"], vals: Record<string, unknown>) {
  const cols = ["source", "file", "line", "col"];
  return db.table("m_error_report").valuesToFragment(
    Object.fromEntries(cols.map(c => [c, vals[c] === "null" ? null : vals[c] ?? null])),
  );
}

// Cutoff in the table's "YYYY-MM-DD HH:MM:SS" time format; compares via the time index.
const daysAgo = (days: number) => new Date(Date.now() - days * 86400e3).toISOString().slice(0, 19).replace("T", " ");

// WHERE for search/filter, used by the list and "delete matching". By input type: id/log_id, ip,
// or fulltext on message/file (mysql; sqlite/pg use LIKE, no worse than the grouped view).
function filterWhere(db: App["db"], vars: Record<string, unknown>) {
  const search  = String(vars.search ?? "").trim();
  const fSource = String(vars.source ?? "");
  const fPrio   = String(vars.prio ?? "");
  const fRange  = Number(vars.range) || 0; // days; bounds the group scan via the time index
  const conds = [];
  if (fSource) conds.push(sql`source = ${fSource}`);
  if (fPrio)   conds.push(sql`prio = ${fPrio}`);
  if (fRange)  conds.push(sql`time >= ${daysAgo(fRange)}`);
  if (search) {
    const ftCol = search.includes("/") ? "file" : "message";
    const words = search.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3).slice(0, 4);
    if (/^\d+$/.test(search)) conds.push(sql`(id = ${Number(search)} OR log_id = ${Number(search)})`);
    else if (/[.:]/.test(search) && /^[\da-f.:]+$/i.test(search)) conds.push(sql`ip = ${search}`);
    // words shorter than ft_min_token_size never match the fulltext index — return nothing instead of a full scan
    else if (db.dialect === "mysql") conds.push(words.length ? sql`MATCH(${sql.id(ftCol)}) AGAINST (${words.map(w => `+${w}*`).join(" ")} IN BOOLEAN MODE)` : sql`${false}`);
    else conds.push(sqlSearch(search, [ftCol]).where);
  }
  return conds.length ? sql.join(conds, " AND ") : sql`${true}`;
}

// List part — re-rendered live on filter input via cms.reloadPart(nid, "list", form values).
async function list(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t, db } = node.app;
  const orderSql = vars.order !== "num_ip" ? "g.max_id DESC" : "g.num_ip DESC, g.num DESC";
  const where = filterWhere(db, vars);

  const rows = await db.query`
    SELECT e.*,
      g.num,
      g.num_ip,
      g.time,
      g.num_bot,
      g.num_unsupported,
      usr.username AS usr_username
    FROM (
      SELECT source, file, line, col,
        max(id)                    AS max_id,
        count(*)                   AS num,
        count(DISTINCT ip)         AS num_ip,
        max(time)                  AS time,
        sum(CASE WHEN bot THEN 1 ELSE 0 END)            AS num_bot,
        sum(CASE WHEN unsupported_ua THEN 1 ELSE 0 END) AS num_unsupported
      FROM m_error_report
      WHERE ${where}
      GROUP BY source, file, line, col
    ) g
      JOIN m_error_report e ON e.id = g.max_id
      LEFT JOIN log  ON e.log_id   = log.id
      LEFT JOIN sess ON log.sess_id = sess.id
      LEFT JOIN usr  ON sess.usr_id = usr.id
    ORDER BY ${sql.raw(orderSql)}`;

  const filtered = [vars.search, vars.source, vars.prio, vars.range].some(v => String(v ?? "").trim());
  if (!rows.length) return html`<div class=-body>${filtered ? await t`No matching entries` : await t`Great, no errors so far!`}</div>`;

  const { editorLink } = makeFileHelper(ctx);
  const u = ctx.req.url.toURL();
  const trs = [];
  for (const row of rows) {
    const color   = ({ error: "var(--red)", warning: "var(--orange)", notice: "var(--blue)" })[String(row.prio)] ?? "var(--gray)";
    const num     = Number(row.num)     || 0;
    const numBot  = Number(row.num_bot) || 0;
    const numUns  = Number(row.num_unsupported) || 0;
    const share   = (n: number) => html`<div style="display:inline-block; border:1px solid; width:1.875rem; vertical-align:middle">
        <div style="height:.6em; width:${num ? Math.round(n * 100 / num) : 0}%; background:currentColor"></div>
      </div>`;
    const msg     = String(row.message ?? "");
    u.searchParams.set("show", "entries");
    u.searchParams.set("source", String(row.source));
    u.searchParams.set("file", String(row.file));
    u.searchParams.set("line", String(row.line));
    u.searchParams.set("col", String(row.col));
    const entriesUrl = u.search;
    const eUrl     = editorLink(row.file, row.line, row.col);
    const msgShort = msg.slice(0, 300) + (msg.length > 300 ? "…" : "");
    const msgCell  = eUrl ? html`<a target=_blank href="${eUrl}">${msgShort}</a>` : msgShort;
    // the delete button's group as String() writes it, NULL as "null" like the links above (html`` would write "")
    trs.push(html`
<tr u2-href>
  <td style="width:3rem; white-space:nowrap">
    <small class=u2-badge style="--color:${color}">${row.prio || "?"}</small> <small>${num}x</small>
  <td style="width:6rem">
    <a href="${entriesUrl}">${row.num_ip} IPs</a>
  <td style="width:6rem">
    ${row.source}
  <td style="width:6rem; white-space:nowrap">
    <small>
      ${share(numBot)} bots: ${numBot}
    </small><br>
    <small>
      ${share(numUns)} oldies: ${numUns}
    </small>
  <td>
    ${msgCell}<br>
    <small>${u2.el.time(row.time)}</small>
    <div>${row.usr_username}</div>
  <td>
    <button class=u2-unstyle type=button
      data-delete-group
      data-source="${String(row.source)}"
      data-file="${String(row.file)}"
      data-line="${String(row.line)}"
      data-col="${String(row.col)}"
      aria-label=Delete><u2-ico icon=delete aria-hidden=true>✕</u2-ico></button>`);
  }

  return html`
<table class=u2-table>
  <tbody style="vertical-align:baseline">
    ${trs}
</table>`;
}

async function logLinks(node: Node) {
  const url = await backend.toModuleUrl(node, "cms.backend.superuser.requests.log");
  return (value: unknown, filter?: string) => {
    if (value == null || value === "") return "-";
    const href = url(filter ? { search: `${filter}:${value}` } : { id: value });
    return href ? html`<a href="${href}" style="color:inherit">${value}</a>` : value;
  };
}

async function renderEntryList(node: Node, ctx: Ctx, get: Record<string, string>) {
  const { t, db } = node.app;
  const { editorLink, fileDisplay } = makeFileHelper(ctx);

  if (!["source", "file", "line", "col"].some(k => get[k] !== undefined)) return html`<div>${await t`Invalid parameters`}</div>`;
  const where = groupWhere(db, get);

  const [rows, logLink] = await Promise.all([
    db.query`
      SELECT e.*, usr.username
      FROM m_error_report e
        LEFT JOIN log  ON e.log_id   = log.id
        LEFT JOIN sess ON log.sess_id = sess.id
        LEFT JOIN usr  ON sess.usr_id = usr.id
      WHERE ${where} ORDER BY e.time DESC LIMIT 200`,
    logLinks(node),
  ]);
  const badges = await ipBadges(node.app, rows.map((row) => row.ip));

  const trs = [];
  const u = ctx.req.url.toURL();
  const back = ctx.req.url.toURL();
  for (const k of ["show", "source", "file", "line", "col"]) back.searchParams.delete(k);
  for (const row of rows) {
    const eUrl = editorLink(row.file ?? "", row.line, row.col);
    const sample = row.sample ? html`<pre style="font-size:10px; box-shadow:0 0 .3125rem; padding:.25rem">${row.sample}</pre>` : "";
    const fileCell = eUrl
      ? html`<a href="${eUrl}" target=_blank title="${row.file}" style="color:inherit; text-decoration:none">${sample || "edit File"}</a>`
      : sample;

    const btTrs = [];
    const bt = backtraceOf(row.backtrace);
    for (const item of bt) {
      const itemUrl = editorLink(item.file ?? "", item.line, item.col);
      const name = fileDisplay(item.file ?? "");
      btTrs.push(html`<tr>
  <td style="padding-right:1rem">${itemUrl ? html`<a href="${itemUrl}" target=_blank>${name}</a>` : name}
  <td style="padding-right:1rem">${item.function}
  <td>${item.args ? JSON.stringify(item.args) : ""}`);
    }

    u.searchParams.set("id", String(row.id));
    trs.push(html`
<tr u2-href style="white-space:nowrap">
  <td>
    <a href="${u.search}">${u2.el.time(row.time)}</a> <br> ${logLink(row.log_id)}
    <br><button data-delete="${row.id}">delete</button>
  <td>
    <b>${row.message}</b><br>
    ${backend.link(row.request)}<br>
    ${backend.link(row.referer)}<br>
    <small>${row.browser}</small>
    <br><span style="color:${backend.uniqueColor(row.ip)}">${logLink(row.ip, "ip")}</span>${badges(row.ip)}
    <br>${backend.colored(row.username)}
  <td>${fileCell}
  <td>${bt.length ? html`<table>${btTrs}</table>` : ""}`);
  }

  return html.async`
<div class=u2-card style="height:88vh; overflow:auto; flex:1 1 80rem">
  <div class=-head><a href="${back.search || "?"}">← ${t`Errors`}</a> &nbsp; ${get.file} : ${get.line} : ${get.col}</div>
  <table class=u2-table>
    <tbody style="vertical-align:baseline">
      ${trs}
  </table>
</div>`;
}

async function renderDetail(node: Node, ctx: Ctx, id: number) {
  const { t, db } = node.app;
  const { editorLink, fileDisplay } = makeFileHelper(ctx);

  const [error, logLink] = await Promise.all([
    db.row`SELECT * FROM m_error_report WHERE id = ${id}`,
    logLinks(node),
  ]);
  if (!error) return html`<div>${await t`Error entry not found`}</div>`;
  const badges = await ipBadges(node.app, [error.ip]);

  const log  = error.log_id ? await db.row`SELECT * FROM log WHERE id = ${error.log_id}` : null;
  const sess = log?.sess_id  ? await db.row`SELECT * FROM sess WHERE id = ${log.sess_id}` : null;
  const usr  = sess?.usr_id  ? await db.row`SELECT * FROM usr  WHERE id = ${sess.usr_id}` : null;

  const btTrs = [];
  const bt = backtraceOf(error.backtrace);
  for (const item of bt) {
    const itemUrl = editorLink(item.file ?? "", item.line, item.col);
    const position = html`<span style="opacity:.6">: ${item.line}${item.col ? " : " + item.col : ""}</span>`;
    const fileCell = itemUrl
      ? html`<a href="${itemUrl}" target=_blank>${fileDisplay(item.file ?? "")} ${position}</a>`
      : html`${item.file} ${position}`;
    btTrs.push(html`
<tr>
  <td>${fileCell}
  <td>${item.function}
  <td>${item.args ? JSON.stringify(item.args) : ""}`);
  }

  const historyOf = ctx.req.query.history_of ?? "ip";
  let historyWhere: Sql | null = null;
  if      (historyOf === "ip"     && error.ip)       historyWhere = sql`log.ip_id IN (SELECT id FROM log_ip WHERE ip = ${error.ip})`;
  else if (historyOf === "sess"   && log?.sess_id)   historyWhere = sql`log.sess_id = ${log.sess_id}`;
  else if (historyOf === "client" && log?.client_id) historyWhere = sql`log.client_id = ${log.client_id}`;

  let historyTrs: HtmlString[] = [];
  if (historyWhere) {
    const logs = await db.query`
      SELECT log.*, url.url, referer.url AS referer
      FROM log
        LEFT JOIN log_url url     ON log.url_id     = url.id
        LEFT JOIN log_url referer ON log.referer_id = referer.id
      WHERE ${historyWhere}${error.log_id ? sql` AND log.id <= ${error.log_id}` : sql``}
      ORDER BY log.id DESC LIMIT 30`.catch(() => []);

    const eu = ctx.req.url.toURL(); eu.searchParams.delete("history_of");
    const byLog = Map.groupBy(
      logs.length ? await db.query`SELECT id, log_id, message FROM m_error_report WHERE ${sql.in("log_id", logs.map(l => l.id))} ORDER BY id DESC`.catch(() => []) : [],
      (e) => e.log_id,
    );
    historyTrs = logs.map((item) => {
      const errorLinks = (byLog.get(item.id) ?? []).map((eItem) => {
        eu.searchParams.set("id", String(eItem.id));
        return html`<a style="color:var(--red); border:1px solid; border-width:1px 0; padding:.1875rem 0; margin-bottom:-1px; display:block" href="${eu.search}">${eItem.id === error.id ? html.raw("&#x25B6;&#xFE0E;") : ""} ${eItem.message}</a>`;
      });
      return html`
<tr>
  <td>${u2.el.time(item.time)} <br> Session: <span style="color:${backend.uniqueColor(item.sess_id)}">${logLink(item.sess_id, "session")}</span> <br> Log-ID: ${logLink(item.id)}
  <td>
    ${backend.link(item.url)}<br>
    <div style="font-size:.9em; color:#aaa">${item.referer}</div>
    ${errorLinks}
  <td><div style="max-width:37.5rem; overflow:auto">${item.post}</div>`;
    });
  }

  const hu = ctx.req.url.toURL(); hu.searchParams.set("id", String(id));
  const histHref = (h: string) => { hu.searchParams.set("history_of", h); return hu.search; };
  const historyLinks = html`
<a href="${histHref("ip")}">IP</a>
${log ? html`<a href="${histHref("sess")}">Session</a> | <a href="${histHref("client")}">Client</a>` : ""}`;

  const fileUrl = editorLink(error.file ?? "", error.line, error.col);
  const sample = error.sample ? html`<pre style="box-shadow:0 0 .625rem; padding:.625rem">${error.sample}</pre>` : "";
  const fileBlock = fileUrl
    ? html`<a style="color:inherit; text-decoration:none" target=_blank href="${fileUrl}">
      <b>${fileDisplay(error.file ?? "")}</b> line: ${error.line} column: ${error.col}
      ${sample}
    </a>`
    : html`<b>${error.file}</b> line: ${error.line} column: ${error.col}
    ${sample}`;

  return html.async`
<div class=u2-flex style="font-size:.95em">
  <div class=u2-card style="overflow:auto; width:auto; flex:1 1 20rem">
    <div class=-head>${t`Error`}</div>
    <div>
      <p>
        <span style="color:var(--red)">${error.source} ${error.prio}:</span>
        ${error.message}
      </p>
      ${fileBlock}
    </div>
    <table class=u2-table>
      <tr><th>${t`Id`}<td>${error.id}
      <tr><th>${t`Request`}<td>
        ${backend.link(error.request)}<br>
        <small>${t`Referer`} ${backend.link(error.referer)}</small>
      <tr><th>${t`Browser`}<td><small>${error.browser}</small>
      <tr><th>${t`Time`}<td>${u2.el.time(error.time)} <small>(Log-ID ${logLink(error.log_id)})</small>
      <tr><th>${t`IP`}<td><span style="color:${backend.uniqueColor(error.ip)}">${logLink(error.ip, "ip")}</span>${badges(error.ip)}
    </table>
    <div>
      ${sess ? html`<b>Sess</b><pre>${JSON.stringify(sess, null, 2)}</pre>` : ""}
      <button data-delete="${error.id}">delete</button>
    </div>
  </div>

  <div class=u2-card style="overflow:auto;">
    <div class=-head>${t`Backtrace`}</div>
    <table class=u2-table>
      <thead><tr>
        <th>${t`File`}
        <th>${t`Function`}
        <th>${t`Arguments`}
      <tbody>${btTrs}
    </table>
  </div>

  <div class=u2-card style="overflow:auto;">
    <div class=-head>${t`User`}</div>
    <div>
      ${usr ? html`<pre>${JSON.stringify({ ...usr, pw: undefined }, null, 2)}</pre>` : html.async`(${t`no user`})`}
    </div>
  </div>

  <div class=u2-card style="overflow:auto;">
    <div class=-head>${t`History`}</div>
    <div style="flex-grow:0">${t`History of:`} ${historyLinks}</div>
    <table class=u2-table>
      <thead><tr>
        <th>${t`Time / Session`}
        <th>${t`URL / Referer`}
        <th>${t`POST`}
      <tbody>${historyTrs}
    </table>
  </div>
</div>`;
}

export async function backendDashboardWidget(app: App, page?: Node): Promise<HtmlString> {
  const rows = await app.db.query`
    SELECT e.prio, e.source, e.file, e.line, e.col, e.message, g.num
    FROM (
      SELECT prio, source, file, line, col, max(id) AS max_id, count(*) AS num
      FROM m_error_report
      WHERE time >= ${daysAgo(7)}
      GROUP BY prio, source, file, line, col
    ) g
    JOIN m_error_report e ON e.id = g.max_id
    ORDER BY CASE e.prio WHEN 'error' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, g.max_id DESC
    LIMIT 5`.catch(() => []);

  if (!rows.length) return html`<span style="color:var(--green)">&#10003; No entries (last 7 days)</span>`;

  const baseUrl = page ? await page.url() : "";

  const color: Record<string, string> = { error: "var(--red)", warning: "var(--orange)", notice: "var(--gray)" };
  const trs = [];
  for (const row of rows) {
    const c = color[row.prio] ?? "#333";
    const detailUrl = backend.toUrl(baseUrl, { show: "entries", source: row.source, file: row.file, line: row.line, col: row.col });
    const msg = html`<span style="max-width:12.5rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block">${row.message}</span>`;
    trs.push(html`<tr u2-href>
    <td><span style="color:${c};font-weight:bold">${row.prio}</span>
    <td>${row.source}
    <td>${detailUrl ? html`<a href="${detailUrl}">${msg}</a>` : msg}
    <td style="color:#888">${row.num}x`);
  }

  return html`<div style="overflow:auto; padding:0">
<table class=u2-table style="width:100%">
  <thead><tr>
    <th>Prio
    <th>Source
    <th>Message
    <th>Count
  <tbody>${trs}
</table></div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    parts: { list },
  },
};

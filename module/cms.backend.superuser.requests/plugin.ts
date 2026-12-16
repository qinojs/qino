import { getCtx, html, sql, unixTime } from "@qino/qino";
import { backend, renderDashboard } from "@qino/qino/cms.backend";

import { dashboardLogUrl, logLinks } from "./mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;
const { uniqueColor } = backend;

// Everything here is either an indexed time range or the newest log rows (primary key range).
const WINDOW = 20000;
const TOP = 20;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Requests", de: "Anfragen" });
}

const int = (n: unknown) => (Number(n) || 0).toLocaleString("de-CH");
const count = (query: Promise<unknown>) => query.catch(() => 0);

/** Request, client and user counts over short, indexed time ranges. */
async function counts(app: App) {
  const db = app.db;
  const now = unixTime();
  const hour = now - 3600, day = now - 86400;
  const others = sql`(log.client_id IS NULL OR log.client_id != ${getCtx().clientId})`;
  const [lastHour, lastDay, clients, users, online] = await Promise.all([
    count(db.one`SELECT count(*) FROM log WHERE time >= ${hour} AND ${others}`),
    count(db.one`SELECT count(*) FROM log WHERE time >= ${day} AND ${others}`),
    count(db.one`SELECT count(DISTINCT client_id) FROM log WHERE time >= ${day} AND ${others}`),
    count(db.one`SELECT count(DISTINCT sess.usr_id) FROM log JOIN sess ON log.sess_id = sess.id WHERE log.time >= ${day} AND sess.usr_id IS NOT NULL AND ${others}`),
    count(db.one`SELECT count(*) FROM sess WHERE access >= ${now - 900}`),
  ]);
  return { lastHour, lastDay, clients, users, online };
}

/** Top requests and external referers of recent requests: one scan, counted in JS, urls via IN list. */
async function recent(app: App) {
  const db = app.db;
  const ctx = getCtx();
  const rows = await db.query`
    SELECT url_id, referer_id FROM log
     WHERE client_id IS NULL OR client_id != ${ctx.clientId}
     ORDER BY id DESC LIMIT ${WINDOW}`.catch(() => []);
  const top = (col: string, n: number) => {
    const m = new Map<number, number>();
    for (const row of rows) {
      const value = row[col];
      if (value == null) continue;
      const id = Number(value);
      m.set(id, (m.get(id) ?? 0) + 1);
    }
    return [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
  };
  const urls = top("url_id", TOP);
  const refs = top("referer_id", 200); // own-host referers are dropped below
  const ids = [...urls, ...refs].map(([id]) => id);
  const names = ids.length ? await db.indexCol<string>`SELECT id, url FROM log_url WHERE ${sql.in("id", ids)}` : new Map<string, string>();
  const named = (list: [number, number][]) => list.map(([id, n]) => [String(names.get(String(id)) ?? ""), n] as const);
  const ownHost = ctx.req.url.host;
  return {
    total: rows.length,
    urls: named(urls),
    referers: named(refs)
      .filter(([url]) => { const u = URL.parse(url); return u && u.host !== ownHost; })
      .slice(0, TOP),
  };
}

function topTable(rows: (readonly [string, number])[], total: number, cells: (url: string) => HtmlString) {
  return html`<div style="overflow:auto; padding:0"><table class=u2-table>${rows.map(([label, n]) => html`<tr>
    ${cells(label)}
    <td style="text-align:right">${int(n)}
    <td style="text-align:right"><small>${total ? Math.round(n / total * 100) : 0}%</small>`)}</table></div>`;
}

async function render(node: Node) {
  const { t } = node.app;
  const [r, dashboard] = await Promise.all([recent(node.app), renderDashboard(node)]);
  const link = logLinks(await dashboardLogUrl(await node.page()));
  const urlCell = (url: string) => html`<td style="word-break:break-all">${link("url", url)}`;

  // referer split into its domain (colored) and the rest
  const refererCells = (url: string) => {
    const u = new URL(url);
    return html`<td style="color:${uniqueColor(u.host)}">${link("referer", u.origin + "/*", u.host)}<td style="word-break:break-all">${link("referer", url, u.pathname + u.search)}`;
  };
  return html.async`<div class=u2-flex>
  ${dashboard}
  <div class=u2-flex>
    <div class=u2-card style="flex:1 1 30rem">
        <div class=-head>${t`Top requests`} <small>(${t`last ${WINDOW} requests`})</small></div>
        ${topTable(r.urls, r.total, urlCell)}
    </div>
    <div class=u2-card style="flex:1 1 30rem">
        <div class=-head>${t`Top external referers`}</div>
        ${topTable(r.referers, r.total, refererCells)}
    </div>
  </div>
</div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const t = app.t;
  const c = await counts(app);
  return html.async`<div>
    <b>${int(c.lastDay)}</b> ${t`requests (24h)`} · ${int(c.lastHour)} ${t`last hour`}<br>
    <small>${int(c.clients)} ${t`clients`} · ${int(c.users)} ${t`logged-in users`} · ${int(c.online)} ${t`active sessions`}</small>
</div>`;
}

export const cms = {
  node: {
    access: 1,
    render,
  },
};

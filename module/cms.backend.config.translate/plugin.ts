import { html, sql, sqlSearch } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import api from "./nodeApi.ts";

import type { HtmlString, App, Row, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, "cms.backend.config.translate", { en: "Translate", de: "Übersetzen" });
}

/** The translations of a smalltext row `s` are the smalltext_lang rows `l` with its key. */
export const own = sql`l.hash = s.hash AND l.namespace = s.namespace`;
/** The site's languages a text needs a translation in: not English, the originals are. */
export const targets = (app: App) => app.languages.all.filter((lang) => lang !== "en");
/** A row `s` lacks a translation in `langs`. */
export const missing = (langs: string[]) => sql`${missingIn(langs)} > 0`;
const missingIn = (langs: string[]) =>
  sql`(${langs.length} - (SELECT count(*) FROM smalltext_lang l WHERE ${own} AND ${sql.in("l.lang", langs)}))`;
/** How many texts of the namespace filter `ns` lack a translation. */
export const countMissing = async (app: App, ns?: unknown) =>
  Number(await app.db.one`SELECT count(*) FROM smalltext s WHERE ${inNs(ns)} AND ${missing(targets(app))}`);
/** Whether the use of texts is being counted: switched on, and a module (dev) that counts. */
const counting = async (app: App) => !!app.languages.onUse && !!await app.settings.core.smalltext.counter;
export const key = (row: Row) => `${row.hash}|${row.namespace}`;

/** The translations of `rows`, by key(row): { lang: text }. One query. */
export async function textsOf(app: App, rows: Row[]): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>();
  if (!rows.length) return out;
  for (const l of await app.db.query`SELECT hash, namespace, lang, text FROM smalltext_lang
    WHERE ${sql.in("hash", new Set(rows.map((r) => String(r.hash))))}`) {
    out.getOrInsertComputed(key(l), () => ({}))[String(l.lang)] = String(l.text);
  }
  return out;
}

/** The namespace filter's value for no filter — "" is the global namespace. */
const ALL = "*";
/** The smalltext rows the namespace filter `ns` leaves. */
export const inNs = (ns: unknown = ALL) => ns === ALL ? sql`1 = 1` : sql`namespace = ${String(ns)}`;

const PER_PAGE = 100;

async function table(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { app } = node, { db, t } = app;
  const langs = app.languages.all;
  const counter = await counting(app);

  const v = vars ?? ctx.req.query;
  const search = String(v.search ?? "").trim();
  const ns = String(v.ns ?? ALL);
  const orderRaw = String(v.order ?? "missing");
  const dir = String(v.dir ?? "desc").toLowerCase() === "asc" ? "ASC" : "DESC";
  const sortable = ["namespace", "original", "missing", ...counter ? ["count"] : [], ...langs];
  const order = sortable.includes(orderRaw) ? orderRaw : "missing";

  const conditions = [inNs(ns)];
  if (search) conditions.push(sql`(${sqlSearch(search, ["s.namespace", "s.original"]).where} OR EXISTS (SELECT 1 FROM smalltext_lang l WHERE ${own} AND ${sqlSearch(search, ["l.text"]).where}))`);
  const where = sql.join(conditions, " AND ");
  const orderExpr = order === "missing" ? missingIn(targets(app))
    : langs.includes(order) ? sql`(SELECT l.text FROM smalltext_lang l WHERE ${own} AND l.lang = ${order})` : sql.id(order);

  const [count, missingCount] = await Promise.all([
    db.one`SELECT count(*) FROM smalltext s WHERE ${where}`,
    countMissing(app, ns),
  ]);
  const total = Number(count), pages = Math.max(1, Math.ceil(total / PER_PAGE));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(v.page)) || 1)); // the last one can vanish under an edit
  const rows = await db.query`SELECT s.* FROM smalltext s WHERE ${where}
    ORDER BY ${orderExpr} ${sql.raw(dir)}, s.namespace, s.hash LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`;
  const [texts, tTranslate, tDelete, tConfirm] = await Promise.all([textsOf(app, rows), t`Translate`, t`Delete`, t`Delete this text and its translations?`]);

  const nextDir = (col: string) => col === order && dir === "DESC" ? "asc" : "desc";
  const sortMark = (col: string) => col === order ? (dir === "ASC" ? " ↑" : " ↓") : "";

  const langTh = langs.map(l => html`<th data-sort="${l}" data-dir="${nextDir(l)}">${l}${sortMark(l)}`);

  const rowsHtml = rows.map((row) => {
    const langTds = langs.map(l => html`<td><textarea data-lang="${l}" aria-label="${l}">${texts.get(key(row))?.[l]}</textarea>`);
    return html`<tr data-hash="${row.hash}" data-ns="${row.namespace}">
      ${ns === ALL ? html`<td class=-namespace>${row.namespace}` : ""}
      <td><div class=-original title="${row.original}">${row.original}</div>
      ${langTds}
      ${counter ? html`<td>${row.count}` : ""}
      <td><button class=u2-unstyle data-action=translate_entry title="${tTranslate}"><u2-ico icon=translate>↻</u2-ico></button>
      <td><button class=u2-unstyle data-action=delete_entry title="${tDelete}" u2-confirm="${tConfirm}"><u2-ico icon=delete>✕</u2-ico></button>
    `;
  });

  // the toolbar and the pager stay as the table reloads; it tells them where it stands
  return html`
  <table class="u2-table -Sticky" data-page=${page} data-pages=${pages} data-total=${total} data-missing=${missingCount} data-counting=${counter ? 1 : 0}>
    <thead><tr>
      ${ns === ALL ? html`<th data-sort=namespace data-dir="${nextDir("namespace")}">NS${sortMark("namespace")}` : ""}
      <th data-sort=original data-dir="${nextDir("original")}">original${sortMark("original")}
      ${langTh}
      ${counter ? html`<th data-sort=count data-dir="${nextDir("count")}">count${sortMark("count")}` : ""}
      <th width=10>
      <th width=10>
    <tbody>${rowsHtml}
  </table>`;
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const app = node.app, { t, db } = app;
  const [counterOn, namespaces] = await Promise.all([
    app.settings.core.smalltext.counter,
    db.query`SELECT DISTINCT namespace FROM smalltext ORDER BY namespace`,
  ]);
  const { query } = ctx.req;
  const search = (query.search ?? "").trim();
  const ns = query.ns ?? ALL;
  const noCounter = !app.languages.onUse; // no module counts: nothing to switch on

  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${t`Translate`}</div>
    <div class=-tools>
      <input type=search data-search value="${search}" placeholder="${t`Search`}…">
      <select data-namespace aria-label="${t`Namespace`}">
        <option value="${ALL}">${t`All namespaces`}</option>
        ${namespaces.map(({ namespace }) => html.async`<option value="${namespace}" ${namespace === ns ? "selected" : ""}>${namespace || t`Global`}</option>`)}
      </select>
      <button data-action=translate_untranslated>${t`Translate missing`} (<span data-missing-count></span>)</button>
      <output data-status></output>
    </div>
    <div class=-pager>
      <u2-pagination total=1 current=1></u2-pagination>
      <span>${t`Total`}: <span data-total></span></span>
    </div>
    <div style="overflow:auto; padding:0; max-height:90vh" cms-part=table>
      ${table(node, { ctx })}
    </div>
  </div>
  <div class=u2-card>
    <div class=-head>${t`Unused texts`}</div>
    <div class=-tools>
      <label ${noCounter ? html.async`title="${t`Counting needs the module dev`}"` : ""}><input type=checkbox data-counter ${counterOn ? "checked" : ""} ${noCounter && !counterOn ? "disabled" : ""}> ${t`Counter`}</label>
      <span data-counting hidden>
        <button data-action=count_clean>${t`Clear counter`}</button>
        <button data-action=delete_not_used u2-confirm="${t`Delete all texts that were not counted and have no translation?`}">${t`Delete unused`}</button>
      </span>
      <output data-status></output>
    </div>
  </div>
</div>`;
}

export function backendDashboardWidget(app: App): Promise<HtmlString> {
  const { db, t } = app;
  return html.async`<div style="overflow:auto; padding:0">
<table class=u2-table style="white-space:nowrap">
  <tr><td>${t`Entries`}:<td>${db.one`SELECT count(*) FROM smalltext`}
  <tr><td>${t`Missing translations`}:<td>${countMissing(app)}
</table>
</div>`;
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api,
    parts: { table },
  },
};

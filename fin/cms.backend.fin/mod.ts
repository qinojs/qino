import { html, requestStorage, sql } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { fromMinor, toMinor, today } from "@qino/qino/fin";
import { provider } from "@qino/qino/fin.payment";

import type { App, DbFile, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const FORMATS = new Map<string, Intl.NumberFormat>();

/** Minor units as the request's language writes the currency: `CHF 472.26`, `JPY 1,000`. */
export function money(amount: unknown, currency: unknown): string {
  // without a currency its decimals are unknown: the amount as stored
  if (!currency) return String(amount ?? "");
  const code = String(currency), lang = requestStorage.getStore()?.lang ?? "en";
  if (FORMATS.size > 100) FORMATS.clear(); // lang comes from requests: bounded
  const format = FORMATS.getOrInsertComputed(`${lang}\0${code}`,
    () => new Intl.NumberFormat(lang, { style: "currency", currency: code }));
  return format.format(fromMinor(Number(amount), code) + 0); // a negated zero (-0) is written without a sign
}

const nowrap = (text: string) => html`<span style="white-space:nowrap">${text}</span>`;

/** Every `n units`: "1 year", "3 months". */
export const every = (app: App, unit: unknown, count: unknown) =>
  html.async`${Number(count) > 1 ? `${count} ` : ""}${unit === "month" ? app.t`month` : app.t`year`}`;

/** What a person types (`120.50`, `120,50`, `1'200`) as minor units of the currency. A unit price
 *  (`fine`) may be finer than a minor unit: four more decimals are kept, 0.2345 CHF is 23.45. */
export function parseAmount(value: unknown, currency: string, { fine = false } = {}): number {
  const scale = fine ? 1e4 : 1;
  const amount = toMinor(Number(String(value ?? "").replace(/['\s]/g, "").replace(",", ".")) * scale, currency);
  if (!Number.isSafeInteger(amount)) throw new Error(`Not an amount: ${value}`);
  return amount / scale;
}

/** Minor units as typed into a field: `120`, `0.2345` — no grouping, a point; nothing for none. */
export const inputAmount = (minor: unknown, currency: unknown): string =>
  minor == null || minor === "" ? "" : currency ? String(fromMinor(Number(minor), String(currency))) : String(minor);

/** A file as the fin pages send it (see `files` in pub/panel.js), stored as dbFile. */
export async function fileOf(app: App, sent: { name: string; type: string; data: string }): Promise<DbFile> {
  const bytes = Uint8Array.fromBase64(String(sent.data));
  return app.dbFiles.add(new File([bytes], String(sent.name || "file"), { type: String(sent.type || "") }));
}

/** Amounts per currency: `CHF 120.00 · EUR 30.00`, or a dash for none. */
export const amounts = (rows: Record<string, unknown>[], key = "amount"): HtmlString | string =>
  rows.length
    ? html.join(rows.map((row) => nowrap(money(row[key], row.currency))), " · ")
    : "—";

/** A status's color, the same on every fin page; the quiet ones (draft, canceled …) have none. */
const STATUS: Record<string, string> = {
  open: "--blue",
  pending: "--yellow",
  processing: "--orange",
  paid: "--green",
  failed: "--red",
  uncollectible: "--red",
  refunded: "--blue",
};

/** The source a payment is recorded from, as typed, `bank` where none. A payment provider is no
 *  source: what is paid through it is not recorded by hand. */
export async function sourceOf(app: App, value: unknown): Promise<string> {
  const source = String(value ?? "").trim() || "bank";
  if (provider(app, source)) throw new Error(await app.t`${source} is a payment provider, not a source to record from`);
  return source;
}

/** The sources money is recorded from, as a `<datalist>` for an input's `list`: `bank`, and those the
 *  books give an account of their own (`fin.accounting.accounts.moneyBy`) — not payment providers —,
 *  each with its account. */
export async function sources(app: App, id: string): Promise<HtmlString> {
  const books = app.modules.linked("fin.accounting") ? await import("@qino/qino/fin.accounting") : undefined;
  const money = books ? String(await app.settings["fin.accounting"].accounts.money ?? "") : "";
  const listed: [string, string][] = [["bank", money], ...books ? await books.moneyBy(app) : []];
  const all = new Map(listed.filter(([source]) => !provider(app, source)));
  const numbers = [...new Set(all.values())].filter(Boolean);
  const names = numbers.length
    ? await app.db.indexCol<string>`SELECT number, name FROM accounting_account WHERE ${sql.in("number", numbers)}`
    : new Map<string, string>();
  return html`<datalist id="${id}">${[...all].map(([source, number]) =>
    html`<option value="${source}">${number} ${names.get(number)}`)}</datalist>`;
}

/** A small badge, in a color of the palette (`--red`) where it should stand out. */
export const badge = (content: unknown, color = ""): Promise<HtmlString> =>
  html.async`<small class=u2-badge${color ? html.raw(` style="--color:var(${color})"`) : ""}>${content}</small>`;

/** A dashboard widget's rows, the most pressing first: about ten in sight, the rest scrolls. Nothing for none. */
export const widgetList = (rows: unknown[]): Promise<HtmlString> | string => rows.length
  ? html.async`<div style="overflow:auto; max-height:22rem; padding:0"><table class=u2-table style="white-space:nowrap">${rows}</table></div>`
  : "";

/** How many rows a dashboard widget lists. */
export const WIDGET_ROWS = 20;

/** An option of a filter, selected where it is the `current` value. */
export const option = (value: string, label: unknown, current = ""): Promise<HtmlString> =>
  html.async`<option value="${value}"${value === current ? " selected" : ""}>${label}`;

/** A row of a detail table. */
export const field = (label: unknown, value: unknown): Promise<HtmlString> => html.async`<tr><th>${label}<td>${value}`;

/** What is open on invoices one way (`out` receivable, `in` payable), per currency: a credit note
 *  takes off by itself, a pro forma claims nothing. */
export const openInvoices = (app: App, direction: string): Promise<Record<string, unknown>[]> => app.db.query`
  SELECT currency, SUM(total - paid) AS amount FROM invoice
  WHERE direction = ${direction} AND status = 'open' AND type <> 'proforma' GROUP BY currency ORDER BY currency`;

/** Our invoices — reminders with fees too — past their due date. */
const overdue = () => sql`direction = 'out' AND type IN ('invoice', 'reminder') AND status = 'open' AND due < ${today()}`;

/** How many invoices are overdue. */
export const overdueInvoices = (app: App): Promise<number> => app.db.one`SELECT COUNT(*) FROM invoice WHERE ${overdue()}`.then(Number);

/** The overdue invoices, the longest overdue first. */
export const overdueList = (app: App, limit: number): Promise<Record<string, unknown>[]> =>
  app.db.query`SELECT id, number, party, due, total, paid, currency FROM invoice WHERE ${overdue()} ORDER BY due, id LIMIT ${limit}`;

/** What an invoice's or payment's status is called, in the request's language. */
export function statusName(app: App, value: unknown): Promise<string> | string {
  const t = app.t;
  switch (value) {
    case "draft": return t`draft`;
    case "open": return t`open`;
    case "pending": return t`pending`;
    case "processing": return t`processing`;
    case "paid": return t`paid`;
    case "credited": return t`credited`;
    case "failed": return t`failed`;
    case "uncollectible": return t`uncollectible`;
    case "canceled": return t`canceled`;
    case "expired": return t`expired`;
    case "refunded": return t`refunded`;
    default: return String(value ?? "");
  }
}

/** A status as a badge in its color. */
export const status = (app: App, value: unknown): Promise<HtmlString> => badge(statusName(app, value), STATUS[String(value)]);

/** Money in or out as an arrow; `label` says it in words, as title (a t`` may be passed). */
export const direction = (value: unknown, label: unknown): Promise<HtmlString> => value === "in"
  ? html.async`<u2-ico icon=call_received title="${label}">↙</u2-ico>`
  : html.async`<u2-ico icon=call_made title="${label}">↗</u2-ico>`;

/** The texts of the fin pages come from the namespace fin (fin/locale): run `fn` there. */
export const finTexts = <T>(app: App, fn: () => T): T => app.t.with("fin", fn);

/** A page function — render, api — with the texts of the namespace fin. */
export const inFin = <A extends unknown[], R>(fn: (node: Node, ...args: A) => R) =>
  (node: Node, ...args: A): R => finTexts(node.app, () => fn(node, ...args));

/** A user without a login — a supplier, a customer who never signs in — with these columns. */
export const addUser = async (app: App, columns: Record<string, unknown>): Promise<number> =>
  Number(await app.db.table("usr").insert({ ...columns, active: 0, pw: "", superuser: 0 }));

/** A list's last row, where it has more than a page: the pages and `101–200 / 340`, the URL's filters
 *  kept. `page` counts from 1, as `?page=` does. */
export function pager(
  pageUrl: string,
  url: URL,
  { page, shown, total, per, span }: { page: number; shown: number; total: number; per: number; span: number },
): HtmlString | string {
  if (total <= per) return "";
  const at = (p: number | string) => backend.toUrl(pageUrl, { ...Object.fromEntries(url.searchParams), page: p });
  const pages = Math.ceil(total / per), from = (page - 1) * per;
  // its links are the fallback until u2-pagination runs
  return html`<tfoot><tr><td colspan=${span}>
    <u2-pagination total=${pages} current=${page} href="${at("{page}")}">
      ${page > 1 ? html`<a href="${at(page - 1)}" rel=prev>‹</a>` : ""}
      ${page < pages ? html`<a href="${at(page + 1)}" rel=next>›</a>` : ""}
    </u2-pagination>
    <small>${from + 1}–${from + shown} / ${total}</small>`;
}

/** Links to rows of another fin backend page (`?id=`), as text where that page is not installed.
 *  Looks the page up once: for a table, get it before the rows. */
export async function rowLinks(node: Node, module: string): Promise<(id: unknown, label?: string) => HtmlString> {
  const toUrl = await backend.toModuleUrl(node, module);
  return (id, label = `#${id}`) => {
    const url = toUrl({ id });
    return url ? html`<a href="${url}">${label}</a>` : html`${label}`;
  };
}

/** A single link of `rowLinks`. */
export const rowLink = async (node: Node, module: string, id: unknown, label?: string): Promise<HtmlString> =>
  (await rowLinks(node, module))(id, label);

/** Where a `ref` is shown: its backend page and the word for it. */
const REFS: Record<string, [string, string]> = {
  "fin.invoice": ["cms.backend.fin.invoice", "invoice"],
  "fin.payment": ["cms.backend.fin.payment", "payment"],
  "fin.hosting": ["cms.backend.fin.hosting", "domain"],
  "cms.shop": ["cms.backend.shop.orders", "order"],
};

/** `fin.invoice:7`, `cms.shop:12` or `fin.hosting:example.ch/domain` as a link where its page is
 *  there; anything else as text. */
export async function refLink(node: Node, ref: unknown): Promise<HtmlString | string> {
  const [module, rest] = String(ref ?? "").split(":");
  const target = REFS[module];
  const id = rest?.split("/")[0];
  if (!target || !id) return String(ref ?? "");
  return rowLink(node, target[0], id, /^\d+$/.test(id) ? `${target[1]} #${id}` : `${target[1]} ${id}`);
}

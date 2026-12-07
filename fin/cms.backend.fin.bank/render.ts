import { html, sql, sqlSearch } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { badge, money, option, pager, refLink, rowLink } from "@qino/qino/cms.backend.fin";
import * as u2 from "@qino/qino/u2";

import type { App, HtmlString, Row, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const PER_PAGE = 100;

/** The accounts, a statement upload, and the lines — unassigned ones with what they might be. */
export async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const app = node.app, { t, db } = app;
  const url = ctx.req.url.toURL();
  const q = (key: string) => url.searchParams.get(key) ?? "";
  const [self, accounts] = await Promise.all([
    node.page().then((p) => p.url()),
    db.query`
      SELECT a.id, a.name, a.number, a.currency, a.created,
        COUNT(x.id) AS line_count, COALESCE(SUM(x.amount), 0) AS amount,
        SUM(CASE WHEN x.id IS NOT NULL AND x.payment_id IS NULL THEN 1 ELSE 0 END) AS unassigned
      FROM bank_account a LEFT JOIN bank_tx x ON x.account_id = a.id
      GROUP BY a.id, a.name, a.number, a.currency, a.created ORDER BY a.name`,
  ]);
  return html.async`<div class=u2-flex>
  <div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`Accounts`}</div>
    ${accounts.length ? html.async`<table class=u2-table>
      <thead><tr>
        <th>${t`Account`}
        <th>${t`Lines`}
        <th>${t`Unassigned`}
        <th>${t`Sum of the lines`}
      <tbody>${accounts.map((a) => html.async`<tr>
        <td>${a.name === a.number ? "" : html`${a.name}<br>`}<code>${a.number}</code>
        <td style="text-align:end">${Number(a.line_count)}
        <td style="text-align:end">${Number(a.unassigned) ? badge(a.unassigned, "--orange") : "0"}
        <td style="text-align:end; white-space:nowrap">${money(a.amount, a.currency)}`)}
    </table>` : html.async`<p>${t`No account yet — it is created by its first statement.`}`}
  </div>
  <div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`Read a statement`}</div>
    ${app.modules.linked("fin.bank.camt")
      ? html.async`<form data-camt>
        <input type=file name=file accept=".xml,.zip,application/xml,text/xml,application/zip" required multiple>
        <button>${t`Read`}</button>
        <p><small>${t`ISO 20022 camt.053 or camt.054, also as ZIP. Lines read before are skipped.`}</small>
      </form>`
      : html.async`<p>${t`Link fin.bank.camt to read camt files.`}`}
  </div>
  ${app.modules.linked("fin.bank.ebics") ? ebics(app) : ""}
  <div class=u2-card style="flex:1 1 100%">
    <div class=-head>${t`Lines`}</div>
    <form method=get action="${self}">${backend.toFields(self)}
      <input type=search name=search value="${q("search")}" placeholder="${t`Party, reference, text, id`}">
      <select name=account>
        ${option("", t`All accounts`, q("account"))}
        ${accounts.map((a) => option(String(a.id), String(a.name), q("account")))}
      </select>
      <select name=state>
        ${option("", t`All`, q("state"))}
        ${option("open", t`Unassigned`, q("state"))}
        ${option("assigned", t`Assigned`, q("state"))}
      </select>
      <button>${t`Filter`}</button>
    </form>
    <div style="overflow:auto; max-height:70vh; padding:0">${lines(node, url)}</div>
  </div>
</div>`;
}

/** The automatic download from the bank: its settings, the one-time enrolment, how the hourly job went. */
async function ebics(app: App) {
  const t = app.t;
  const { status } = await import("@qino/qino/cron");
  const job = (await status(app)).find((j) => j.id === "fin.bank.ebics:download");
  return html.async`<div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`Automatic reconciliation (EBICS)`}</div>
    <settings-editor source="/api/core/settings/fin.bank.ebics"></settings-editor>
    <form data-ebics>
      <p><small>${t`Once, in this order: create the keys, send INI and HIA, sign the letter and submit it to the bank. Once the bank has activated the user, fetch its keys.`}</small>
      <button name=step value=keys>${t`Create keys`}</button>
      <button name=step value=ini>INI</button>
      <button name=step value=hia>HIA</button>
      <button name=step value=hpb>${t`Fetch bank keys`}</button>
      <button name=step value=sync>${t`Download now`}</button>
    </form>
    ${job?.lastFinished ? html.async`<p><small>${t`Last run`}: ${u2.el.time(job.lastFinished, { second: true })}
      ${job.lastError ? badge(job.lastError, "--red") : ""}</small>` : ""}
  </div>`;
}

/** One page of lines, newest first; an unassigned one with a form to say what it is. */
async function lines(node: Node, url: URL) {
  const app = node.app;
  const t = app.t;
  const q = (key: string) => url.searchParams.get(key) ?? "";
  const sh = sqlSearch(q("search") || q("id"), ["party_name", "reference", "text"], { exact: ["id"] });
  const where = [
    sh.where,
    q("account") ? sql`account_id = ${Number(q("account"))}` : null,
    q("state") === "open" ? sql`payment_id IS NULL` : q("state") === "assigned" ? sql`payment_id IS NOT NULL` : null,
  ].filter(term => term != null);
  const page = Math.max(1, Number(q("page")) || 1);
  const cond = sql.join(where, " AND ");
  const [rows, total] = await Promise.all([
    app.db.query`SELECT * FROM bank_tx WHERE ${cond} ORDER BY date DESC, id DESC LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`,
    app.db.one`SELECT COUNT(*) FROM bank_tx WHERE ${cond}`.then(Number),
  ]);
  if (!rows.length) return html.async`<p>${t`No lines`}`;
  const paid = rows.map((row) => Number(row.payment_id)).filter(Boolean);
  const [guesses, pageUrl, refs] = await Promise.all([
    suggestions(app, rows.filter((row) => !row.payment_id)),
    node.page().then((page) => page.url()),
    // what each payment is for (an invoice): shown with it
    paid.length ? app.db.query`SELECT id, ref FROM payment WHERE ${sql.in("id", paid)}`
      .then((list) => new Map(list.map((p) => [Number(p.id), p.ref]))) : new Map(),
  ]);
  return html.async`<table class=u2-table>
    <thead><tr>
      <th>${t`Id`}
      <th>${t`Date`}
      <th>${t`Amount`}
      <th>${t`Party`}
      <th>${t`Reference`}
      <th>${t`Text`}
      <th>${t`Payment`}
    <tbody>${rows.map((row) => html.async`<tr>
      <td>${row.id}
      <td style="white-space:nowrap">${row.date}
      <td style="text-align:end; white-space:nowrap">${money(row.amount, row.currency)}
      <td>${row.party_name}${row.party_account ? html`<br><small>${row.party_account}</small>` : ""}
      <td>${row.reference ? html`<code style="white-space:nowrap">${readable(String(row.reference))}</code>` : ""}
      <td style="white-space:pre-line">${row.text}
      <td>${row.payment_id
        ? html.async`${rowLink(node, "cms.backend.fin.payment", row.payment_id)}
          ${refs.get(Number(row.payment_id)) ? html.async`<br><small>${refLink(node, refs.get(Number(row.payment_id)))}</small>` : ""}`
        : assignForm(app, row, guesses.get(Number(row.id)) ?? [])}`)}
    ${pager(pageUrl, url, { page, shown: rows.length, total, per: PER_PAGE, span: 7 })}
  </table>`;
}

/** A reference as people read it: a QR reference as `21 00000 00003 …`, a creditor reference in
 *  fours, anything else as it is. */
const readable = (ref: string) =>
  /^\d{27}$/.test(ref) ? `${ref.slice(0, 2)} ${ref.slice(2).replace(/(\d{5})(?=\d)/g, "$1 ")}`
    : /^RF/.test(ref) ? ref.replace(/(.{4})(?=.)/g, "$1 ")
    : ref;

/** What a line could be for: a ref typed in, or an open invoice of the same amount and direction. */
function assignForm(app: App, row: Row, guesses: { ref: string; label: string }[]) {
  return html.async`<form data-assign="${row.id}">
    <input name=ref required size=16 placeholder="fin.invoice:7" list="guesses-${row.id}"
      value="${guesses.length === 1 ? guesses[0].ref : ""}">
    <datalist id="guesses-${row.id}">${guesses.map((g) => html`<option value="${g.ref}">${g.label}`)}</datalist>
    <button>${app.t`Assign`}</button>
  </form>`;
}

/** Open invoices whose rest is exactly a line's amount — money in for issued ones, out for received
 *  ones; a credit note's rest is negative, so it goes out by itself. */
async function suggestions(app: App, open: Row[]) {
  const found = new Map<number, { ref: string; label: string }[]>();
  if (!open.length || !app.modules.linked("fin.invoice")) return found;
  const { refOf } = await import("@qino/qino/fin.invoice");
  // only those whose rest is one of the amounts: the database finds them, not a loop over all
  const amounts = [...new Set(open.map((row) => Math.abs(Number(row.amount))))];
  const invoices = await app.db.query`
    SELECT id, direction, number, currency, total - paid AS rest, party FROM invoice
    WHERE status = 'open' AND ${sql.in(sql`ABS(total - paid)`, amounts)}`;
  // what the line would be: our claim comes in, theirs goes out
  const byKey = Map.groupBy(invoices, (i) => `${i.currency}:${(i.direction === "out" ? 1 : -1) * Number(i.rest)}`);
  for (const row of open) {
    found.set(Number(row.id), (byKey.get(`${row.currency}:${Number(row.amount)}`) ?? []).map((i) => ({
      ref: refOf(Number(i.id)),
      label: `${i.number ?? "#" + i.id} ${JSON.parse(String(i.party ?? "{}"))?.name ?? ""}`.trim(),
    })));
  }
  return found;
}

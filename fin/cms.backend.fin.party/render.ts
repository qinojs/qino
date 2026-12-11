import { html, sql, sqlSearch } from "@qino/qino";
import { backend, renderRowWidgets } from "@qino/qino/cms.backend";
import {
  amounts, badge, money, option, pager, refLink,
} from "@qino/qino/cms.backend.fin";
import { addMonths, mainCurrency, nameOf, today } from "@qino/qino/fin";
import * as u2 from "@qino/qino/u2";

import type { App, HtmlString, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const PER_PAGE = 100;

export function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const url = ctx.req.url.toURL();
  const id = backend.id(url);
  return id ? detail(node, id) : overview(node, url);
}

/**
 * The users invoices are for or from. Who is a customer and who a supplier follows from the
 * invoices: issued to them, received from them — or both.
 */
async function overview(node: Node, url: URL) {
  const app = node.app, { t, db } = app;
  const q = (key: string) => url.searchParams.get(key) ?? "";
  const { where } = sqlSearch(q("search"), ["u.given_name", "u.family_name", "u.organization", "u.address_locality"], {
    exact: ["u.id"],
  });
  const role = q("role");
  const credit = app.modules.linked("fin.payment.credit");
  // current unless asked for former ones too, or searched: something open, or an invoice within two years
  const current = q("former") || q("search") ? null : sql`(MAX(i.date) >= ${addMonths(today(), -24)}
    OR SUM(CASE WHEN i.status = 'open' THEN 1 ELSE 0 END) > 0${credit
      ? sql` OR u.id IN (SELECT usr_id FROM payment_credit GROUP BY usr_id HAVING SUM(amount) <> 0)`
      : sql``})`;
  const conditions = [
    role === "customer" ? sql`SUM(CASE WHEN i.direction = 'out' THEN 1 ELSE 0 END) > 0` : null,
    role === "supplier" ? sql`SUM(CASE WHEN i.direction = 'in' THEN 1 ELSE 0 END) > 0` : null,
    current,
  ].filter((c) => c !== null);
  const having = conditions.length ? sql`HAVING ${sql.join(conditions, " AND ")}` : sql``;
  const parties = sql`
    SELECT u.id, u.given_name, u.family_name, u.organization, u.address_locality,
      SUM(CASE WHEN i.direction = 'out' THEN 1 ELSE 0 END) AS issued,
      SUM(CASE WHEN i.direction = 'in' THEN 1 ELSE 0 END) AS received
    FROM usr u JOIN invoice i ON i.usr_id = u.id
    WHERE ${where}
    GROUP BY u.id, u.given_name, u.family_name, u.organization, u.address_locality ${having}`;
  const page = Math.max(1, Number(q("page")) || 1);
  const [pageUrl, rows, total] = await Promise.all([
    node.page().then((p) => p.url()),
    db.query`${parties} ORDER BY u.family_name, u.given_name, u.id LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`,
    db.one`SELECT COUNT(*) FROM (${parties}) x`.then(Number),
  ]);
  const ids = rows.map((row) => Number(row.id));
  // what is open, per user, direction and currency: what they owe us and what we owe them
  // what users hold as credit, where credit is kept
  const [open, credits] = ids.length
    ? await Promise.all([
      db.query`SELECT usr_id, direction, currency, SUM(total - paid) AS amount FROM invoice
        WHERE status = 'open' AND type <> 'proforma' AND ${sql.in("usr_id", ids)}
        GROUP BY usr_id, direction, currency ORDER BY currency`,
      credit
        ? db.query`SELECT usr_id, currency, SUM(amount) AS amount FROM payment_credit
          WHERE ${sql.in("usr_id", ids)} GROUP BY usr_id, currency HAVING SUM(amount) <> 0 ORDER BY currency`
        : undefined,
    ])
    : [[], undefined];
  const openBy = Map.groupBy(open, (o) => `${o.usr_id}:${o.direction}`);
  const creditBy = credits && Map.groupBy(credits, (c) => Number(c.usr_id));
  const owed = (id: unknown, dir: string) => amounts(openBy.get(`${id}:${dir}`) ?? []);
  return html.async`<div class=u2-flex>
  <div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`Customers & suppliers`}</div>
    <form action="${pageUrl}">${backend.toFields(pageUrl)}
      <input type=search name=search value="${q("search")}" placeholder="${t`Name, place, id`}">
      <select name=role>${option("", t`All`, role)}${option("customer", t`Customers`, role)}${
    option("supplier", t`Suppliers`, role)}</select>
      <label title="${t`Without anything open and without an invoice for two years`}"><input type=checkbox name=former value=1${
    q("former") ? " checked" : ""}> ${t`former too`}</label>
      <button>${t`Filter`}</button>
    </form>
    ${rows.length ? html.async`<div style="overflow:auto; max-height:70vh; padding:0">
      <table class=u2-table style="white-space:nowrap">
      <thead><tr>
        <th>#
        <th>${t`Name`}
        <th>${t`Place`}
        <th>${t`Role`}
        <th>${t`Invoices`}
        <th>${t`Receivable`}
        <th>${t`Payable`}
        ${credits ? html.async`<th>${t`Credit`}` : ""}
      <tbody>${rows.map((row) => html.async`<tr u2-href>
        <td><a href="${backend.toUrl(pageUrl, { id: row.id })}">${row.id}</a>
        <td>${nameOf(row)}
        <td>${row.address_locality}
        <td>${Number(row.issued) ? badge(t`customer`, "--blue") : ""} ${
      Number(row.received) ? badge(t`supplier`, "--orange") : ""}
        <td style="text-align:end">${Number(row.issued) + Number(row.received)}
        <td style="text-align:end">${owed(row.id, "out")}
        <td style="text-align:end">${owed(row.id, "in")}
        ${creditBy ? html.async`<td style="text-align:end">${
      amounts(creditBy.get(Number(row.id)) ?? [])}` : ""}`)}
      ${pager(pageUrl, url, { page, shown: rows.length, total, per: PER_PAGE, span: credits ? 8 : 7 })}
    </table></div>` : html.async`<p>${t`No one with invoices yet`}`}
  </div>
  <div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`New supplier or customer`}</div>
    <form class=u2-stack data-create>
      <u2-fields>
        ${t`Organization`} <input name=organization>
        ${t`Given name`} <input name=given_name>
        ${t`Family name`} <input name=family_name>
      </u2-fields>
      <div>
        <button>${t`Create`}</button>
      </div>
    </form>
    <p><small>${t`Created as a user without a login; the address follows on its page.`}</small>
  </div>
</div>`;
}

/** One party: its name and postal address and its credit, kept here; around them what other modules
 *  know of it (invoices, subscriptions, sign-in …) as cards. */
async function detail(node: Node, id: number): Promise<HtmlString> {
  const app = node.app, { t } = app;
  const pageUrl = node.page().then((page) => page.url());
  const u = await app.db.row`SELECT * FROM usr WHERE id = ${id}`;
  if (!u) return html.async`<div class=u2-card><div>${t`No user`} ${id}</div></div>`;
  const input = (label: string | Promise<string>, name: string, attrs = "") =>
    html.async`${label} <input name=${name} value="${u[name]}"${html.raw(attrs)}>`;
  return html.async`<div class=u2-flex>
  <div class=u2-card style="flex:0 1 auto">
    <div class=-head><a href="${pageUrl}">${t`Customers & suppliers`}</a> › ${nameOf(u)} <small>#${id}</small></div>
    <form class=u2-stack data-save="${id}">
      <u2-fields>
        ${input(t`Organization`, "organization")}
        ${input(t`Given name`, "given_name")}
        ${input(t`Family name`, "family_name")}
        ${input(t`Street`, "street_address")}
        ${input(t`Postal code`, "postal_code", " size=8")}
        ${input(t`Place`, "address_locality")}
        ${input(t`Region`, "address_region")}
        ${input(t`Country`, "address_country", " maxlength=2 size=3 placeholder=CH")}
        ${input(t`IBAN`, "iban", " size=30")}
      </u2-fields>
      <div>
        <button>${t`Save`}</button>
      </div>
    </form>
    <p><small>${t`New invoices take this address; issued ones keep the one they were issued with.`}</small>
  </div>
  ${app.modules.linked("fin.payment.credit") ? credit(node, id) : ""}
  ${renderRowWidgets(node, "usr", id)}
</div>`;
}

/** Address, IBAN and credit, as a card on other pages showing the user (`backendRowWidget`): kept here. */
export async function partyCard(app: App, id: unknown, page: Node): Promise<{ title: string; body: HtmlString } | ""> {
  const usrId = Number(id);
  const u = await app.db.row`SELECT * FROM usr WHERE id = ${usrId}`;
  if (!u) return "";
  const credits = app.modules.linked("fin.payment.credit")
    ? await app.db.query`SELECT currency, SUM(amount) AS amount FROM payment_credit
      WHERE usr_id = ${usrId} GROUP BY currency HAVING SUM(amount) <> 0 ORDER BY currency`
    : [];
  const place = [u.postal_code, u.address_locality].filter(Boolean).join(" ");
  const lines = [nameOf(u), u.street_address, place, u.address_country].filter(Boolean);
  const url = backend.toUrl(await page.url(), { id: usrId });
  const body = await html.async`<div>
    <a href="${url}">${lines[0] || html`#${usrId}`}</a>${lines.slice(1).map((line) => html`<br>${line}`)}
    ${u.iban ? html`<br><small>${u.iban}</small>` : ""}
    ${credits.length ? html.async`<p>${app.t`Credit`} ${amounts(credits)}` : ""}
  </div>`;
  return { title: await app.t`Address`, body };
}

/** A party's credit: the balance per currency, what moved, and adding to it by hand. */
async function credit(node: Node, id: number): Promise<HtmlString> {
  const app = node.app, { t } = app;
  const { moves } = await import("@qino/qino/fin.payment.credit");
  const [rows, balances] = await Promise.all([
    moves(app, id),
    app.db.query`SELECT currency, SUM(amount) AS amount FROM payment_credit
      WHERE usr_id = ${id} GROUP BY currency ORDER BY currency`,
  ]);
  return html.async`<div class=u2-card style="flex:0 1 auto">
    <div class=-head>${t`Credit`} ${amounts(balances)}</div>
    ${rows.length ? html.async`<div style="overflow:auto; max-height:70vh; padding:0">
      <table class=u2-table style="white-space:nowrap">${rows.map((m) => html.async`<tr>
        <td>${u2.el.time(m.created, { narrow: true })}
        <td style="text-align:end">${money(m.amount, m.currency)}
        <td>${m.text}
        <td>${refLink(node, m.ref)}`)}
      </table></div>` : ""}
    <form data-credit="${id}">
      <input name=amount inputmode=decimal size=8 placeholder="${t`Amount`}" required>
      <input name=currency value="${mainCurrency(app)}" maxlength=3 size=4 required>
      <input name=text placeholder="${t`Why`}">
      <button>${t`Add credit`}</button>
    </form>
  </div>`;
}

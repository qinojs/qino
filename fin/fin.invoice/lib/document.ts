// deno-lint-ignore-file no-explicit-any -- party and organization are plain data of any shape
import { Ctx, fs, html, inlinePolicy, requestStorage, sanitizeHtml } from "@qino/qino";
import { fromMinor } from "@qino/qino/fin";
import { file } from "@qino/qino/identity";
import { currency as currencies } from "@qino/qino/locale.currency";

import { lineOf, totals } from "./totals.ts";

import type { App, DbFile, Row } from "@qino/qino";

/** The invoice as an HTML document, in its own language — the default a site may replace. Sender
 *  is `identity.organization`, the recipient the invoice's `party`; both have the same shape. */
export async function document(
  app: App,
  invoice: Row,
  lines: Row[],
  listed: Row[] = [],
  slips: () => Promise<string[]> = async () => [],
): Promise<string> {
  const lang = languageOf(app, invoice);
  // a credit note reads as what it gives back: its negative amounts shown positive
  if (invoice.type === "credit_note") {
    lines = lines.map((l) => ({ ...l, quantity: -Number(l.quantity), amount: -Number(l.amount) }));
  }
  return inLang(app, lang, async () => {
    const t = app.t;
    const sender = await organization(app);
    const party = JSON.parse(String(invoice.party ?? "{}")) ?? {};
    // a credit note asks for no payment: no due date, no term
    const asks = invoice.type !== "credit_note";
    const locale = localeOf(lang, sender);
    const money = moneyFormat(locale, String(invoice.currency));
    const day = dayFormat(locale);
    const qty = new Intl.NumberFormat(locale);
    const sum = totals(lines.map(lineOf), Boolean(invoice.tax_included));
    // no tax: no tax rows; one rate: it shows below the lines, a column only where rates differ
    const taxed = sum.rates.some((r) => r.rate);
    const perLine = sum.rates.length > 1;
    const span = perLine ? 5 : 4;
    const logo = await logoUrl(app);
    const brand = app.settings.identity.brand;
    const accent = await brand.accentColor || await brand.primaryColor;
    // the site's own CSS is outside the layer, so it wins over every rule here; it must not close the style element
    const css = String(await app.settings["fin.invoice"].css ?? "").replaceAll("</", "<\\/");
    // the country only counts across a border, as on any letter
    const country = (o: Record<string, any>) => String(o.address?.addressCountry ?? "").toUpperCase();
    const abroad = !!country(party) && country(party) !== country(sender);
    const vat = (o: Record<string, any>) => o.vatID ? html.async`\n${t`VAT ID`} ${o.vatID}` : "";
    // a reminder lists what is overdue, and asks for that and its own lines
    const due = sum.total + listed.reduce((total, row) => total + Number(row.open), 0);
    // what came in shows below the total; paid in full, it asks for nothing more
    const paid = asks ? Number(invoice.paid ?? 0) : 0;
    const open = asks && paid < sum.total;
    return String(await html.async`<!doctype html>
<html lang="${lang}">
<meta charset="utf-8">
<title>${invoice.number}</title>
<style>
  @page { size: A4; margin: 20mm 20mm 25mm }
  /* a payment slip sits on a page of its own, at the bottom, without margins: a QR bill brings its
     size (210 × 105 mm), anything else its own layout */
  @page slip { margin: 0 }
  @layer invoice {
    .slip { page: slip; break-before: page; height: 297mm; display: flex; flex-direction: column; justify-content: end }
    .slip > svg { display: block }
    body { font-family: system-ui, sans-serif; font-size: 10pt; line-height: 1.4 }
    header { display: flex; justify-content: space-between; align-items: start; margin-bottom: 3em }
    header img { max-height: 4em }
    h1 { font-size: 1.4em }
    address { font-style: normal; white-space: pre-line }
    .to { margin-bottom: 3em }
    table { width: 100%; border-collapse: collapse }
    .pos { width: 2.5em }
    .quantity { width: 4em }
    .price { width: 4em }
    .rate { width: 4em }
    .amount { width: 4em }
    /* a long word (a URL) wraps instead of widening the table, which would shrink the whole print */
    th, td { text-align: start; padding: .3em .5em; vertical-align: top; overflow-wrap: anywhere }
    thead th { border-bottom: .05mm solid }
    .n { text-align: end; white-space: nowrap }
    /* the amounts' currency is in the column head and beside Total */
    tbody .currency, tfoot td .currency { display: none }
    tfoot th, tfoot td { border-top: .05mm solid }
    /* the head repeats on every page, the totals only once at the end; a line is not split */
    tfoot { display: table-row-group }
    tr { break-inside: avoid }
    .total { font-weight: bold }
    .text { margin-top: 2em; white-space: pre-line }
    .description { font-size: .9em; white-space: pre-line }
    /* highlighted in the brand's color, where it has one */
    ${accent ? html`mark { background: color-mix(in srgb, ${accent} 25%, transparent); color: inherit }` : ""}
    /* on screen: the sheets as they come out of the printer */
    @media screen {
      html { background: #ccc }
      body { margin: 0; padding: 1rem }
      main, .slip {
        box-sizing: border-box; width: 210mm; min-height: 297mm; margin: 0 auto 1rem;
        background: #fff; box-shadow: 0 0 1em #000a;
      }
      main { padding: 20mm 20mm 25mm }
    }
  }
  ${html.raw(css)}
</style>
<main>
<header>
  <address class=from>${addressBlock(sender, abroad)}${vat(sender)}</address>
  ${logo ? html`<img src="${logo}" alt="">` : ""}
</header>
<address class=to>${addressBlock(party, abroad)}${vat(party)}</address>
<h1>${titleOf(app, invoice, listed)}${invoice.number ? ` ${invoice.number}` : ""}${
  invoice.status === "draft" ? html.async` (${t`draft`})` : ""}</h1>
<p class=meta>
  ${invoice.preceded ? html.async`<span class=preceded>${invoice.type === "credit_note"
    ? t`Corrects invoice ${invoice.preceded}`
    : t`Follows pro forma invoice ${invoice.preceded}`}</span><br>` : ""}
  <span class=date>${t`Date`}: ${day(invoice.date)}</span><br>
  ${open && invoice.due ? html.async`<span class=due>${t`Due`}: ${day(invoice.due)}</span><br>` : ""}
  ${open && invoice.term != null ? html.async`<span class=term>${t`Payable within ${invoice.term} days`}</span>` : ""}
</p>
${listed.length ? html.async`<p>${t`The following invoices are overdue:`}</p>
<table class=overdue>
  <thead><tr>
    <th>${t`Invoice`}
    <th>${t`Date`}
    <th>${t`Due`}
    <th class="n amount">${t`Open amount`} <span class=currency>${invoice.currency}</span>
  <tbody>${listed.map((row) => html`<tr>
    <td>${row.number}
    <td>${day(row.date)}
    <td>${day(row.due)}
    <td class="n amount">${money(Number(row.open))}`)}
</table>` : ""}
${lines.length || !listed.length ? html.async`<table class=lines>
  <thead><tr>
    <th class=pos>${t`Pos.`}
    <th>${t`Description`}
    <th class="n quantity">${t`Quantity`}
    <th class="n price">${t`Unit price`} <span class=currency>${invoice.currency}</span>
    ${perLine ? html.async`<th class="n rate">${t`Tax`}` : ""}
    <th class="n amount">${t`Amount`} <span class=currency>${invoice.currency}</span>
  <tbody>${lines.map((line, i) => html`<tr>
    <td class=pos>${i + 1}
    <td>${line.name}${line.description ? html`<div class=description>${html.raw(sanitizeHtml(line.description, inlinePolicy))}</div>` : ""}
    <td class="n quantity">${qty.format(Number(line.quantity))} ${line.unit}
    <td class="n price">${money(Number(line.price))}
    ${perLine ? html`<td class="n rate">${Number(line.tax_rate)} %` : ""}
    <td class="n amount">${money(Number(line.amount))}`)}
  <tfoot>
    ${taxed ? html.async`<tr>
      <th colspan=${span}>${invoice.tax_included ? t`Total excluding tax` : t`Net`}
      <td class=n>${money(sum.net)}` : ""}
    ${sum.rates.filter((r) => r.rate).map((r) => html.async`<tr>
      <th colspan=${span}>${t`Tax`} ${r.rate} % ${t`on`} ${money(r.net)}
      <td class=n>${money(r.tax)}`)}
    <tr class=total>
      <th colspan=${span}>${t`Total`} ${invoice.currency}
      <td class=n>${money(sum.total)}
    ${paid ? html.async`<tr>
      <th colspan=${span}>${t`Paid`}
      <td class=n>${money(paid)}
    <tr>
      <th colspan=${span}>${t`Amount due`}
      <td class=n>${money(sum.total - paid)}` : ""}
</table>` : ""}
${listed.length ? html.async`<p class=total>${t`Amount due`}: ${money(due)}</p>` : ""}
${invoice.text ? html`<div class=text>${html.raw(sanitizeHtml(String(invoice.text), inlinePolicy))}</div>` : ""}
</main>
${slips().then((list) => list.map((slip) => html`<div class=slip>${html.raw(slip)}</div>`))}
`);
  });
}

/** Formats minor units in the currency's own number of decimals. */
function moneyFormat(locale: string, currency: string) {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency });
  const digits = currencies.decimals(currency);
  const fine = new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: digits + 4 });
  // a unit price may be finer than the currency; only then more decimals are shown
  return (minor: number) => {
    const parts = (Number.isInteger(minor) ? format : fine).formatToParts(minor / 10 ** digits);
    // the currency and the space beside it in a span of their own, for a column to hide
    let a = parts.findIndex((p) => p.type === "currency"), b = a + 1;
    const blank = (i: number) => parts[i]?.type === "literal" && !parts[i].value.trim();
    if (blank(b)) b++;
    else if (blank(a - 1)) a--;
    const text = (from: number, to: number) => parts.slice(from, to).map((p) => p.value).join("");
    return html`${text(0, a)}<span class=currency>${text(a, b)}</span>${text(b, parts.length)}`;
  };
}

/** Formats a `YYYY-MM-DD` day as the locale writes it; nothing for none. */
function dayFormat(locale: string) {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  return (date: unknown) => date ? format.format(new Date(`${date}T00:00:00Z`)) : "";
}

/** Name, contact and postal address, one line each; the country only `abroad`. */
function addressBlock(o: Record<string, any>, abroad: boolean) {
  const a = o.address ?? {};
  const town = [a.postalCode, a.addressLocality].filter(Boolean).join(" ");
  const lines = [o.legalName || o.name, o.contact, a.streetAddress, a.extendedAddress, town, a.addressRegion];
  return html.join([...lines, abroad && a.addressCountry].filter(Boolean), "\n");
}

/** `identity.organization` as a plain object. Settings are read leaf by leaf. */
async function organization(app: App): Promise<Record<string, any>> {
  const o = app.settings.identity.organization;
  const a = o.address;
  const keys = ["streetAddress", "extendedAddress", "postalCode", "addressLocality", "addressRegion", "addressCountry"];
  const [name, legalName, vatID, ...address] = await Promise.all([
    o.name, o.legalName, o.vatID, ...keys.map((k) => a[k]),
  ]);
  return { name, legalName, vatID, address: Object.fromEntries(keys.map((k, i) => [k, address[i]])) };
}

/** The logo inside the document: the PDF is printed without asking the network, and needs no public address. */
async function logoUrl(app: App) {
  const logo = await file(app, "logo").catch(() => undefined);
  const { path, mime } = await logo?.transform({ h: 160 }).catch(() => undefined) ?? {};
  if (!path || !mime) return;
  return `data:${mime};base64,${(await fs.bytes(path)).toBase64()}`;
}

/** A document's title; a reminder's by its level: the first a payment reminder, then counted. */
function titleOf(app: App, invoice: Row, listed: Row[]) {
  const t = app.t;
  const level = Math.max(0, ...listed.map((row) => Number(row.level)));
  return invoice.type === "credit_note"
    ? t`Credit note`
    : invoice.type === "proforma"
    ? t`Pro forma invoice`
    : invoice.type !== "reminder"
    ? t`Invoice`
    : level > 1
    ? t`Reminder ${level - 1}`
    : t`Payment reminder`;
}

/** The mail a document goes out with, in its language: subject, a few lines (asking for `owed`), the PDF. */
export async function mail(app: App, invoice: Row, pdf: DbFile, listed: Row[] = []) {
  const lang = languageOf(app, invoice);
  return inLang(app, lang, async () => {
    const t = app.t;
    const sender = await organization(app);
    const locale = localeOf(lang, sender);
    const currency = String(invoice.currency);
    const format = new Intl.NumberFormat(locale, { style: "currency", currency });
    const money = (minor: number) => format.format(fromMinor(minor, currency));
    const day = dayFormat(locale);
    const due = day(invoice.due);
    const asked = due
      ? await t`Amount due: ${money(Number(invoice.owed))}, payable by ${due}.`
      : await t`Amount due: ${money(Number(invoice.owed))}.`;
    const text = invoice.type === "credit_note"
      ? [await t`Please find our credit note ${invoice.number} attached.`]
      : invoice.type === "reminder"
      ? [
        await t`The following invoices are overdue:`,
        ...await Promise.all(listed.map((row) =>
          t`${row.number} of ${day(row.date)}, due on ${day(row.due)}: ${money(Number(row.open))}`.then((s) => `- ${s}`)
        )),
        "",
        asked,
        await t`If you have paid it in the meantime, please disregard this message.`,
      ]
      : invoice.type === "proforma"
      ? [await t`Please find our pro forma invoice ${invoice.number} attached.`, asked]
      : [await t`Please find our invoice ${invoice.number} attached.`, asked];
    const attachment = { name: pdf.name, type: pdf.mime, content: fs.bytes(pdf.path) };
    return {
      title: `${await titleOf(app, invoice, listed)} ${invoice.number}`,
      text: [...text, "", sender.legalName || sender.name].join("\n"),
      attachments: [attachment],
    };
  });
}

/** A language the site has no texts for is written in its default one, until t`` knows any language. */
export const languageOf = (app: App, invoice: Row): string =>
  app.languages.all.includes(String(invoice.lang)) ? String(invoice.lang) : app.languages.def;

/** The invoice's language, in the sender's country: `de-CH`. */
const localeOf = (lang: string, sender: Record<string, any>) =>
  `${lang}-${String(sender.address?.addressCountry ?? "").toUpperCase()}`.replace(/-$/, "");

/** Run `fn` with translations in `lang`: a context of its own, without a request. */
export async function inLang<T>(app: App, lang: string, fn: () => Promise<T>) {
  const url = new URL(await app.url());
  const ctx = await Ctx.create(app, new Request(url), { appUrl: url.pathname, url });
  ctx.lang = ctx.langUsr = lang;
  // the texts recipients read come with the module fin (locale/)
  return requestStorage.run(ctx, () => app.t.with("fin", fn)).finally(() => ctx.req.cleanup());
}

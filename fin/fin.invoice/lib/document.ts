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
    // a credit note asks for no payment: no due date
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
    // a country written out in capitals on the last line, in the document's language (UPU)
    const regions = new Intl.DisplayNames([lang], { type: "region" });
    const land = (code: string) => (regions.of(code.toUpperCase()) ?? code).toUpperCase();
    const foot = await footOf(app, sender, abroad && land(country(sender)));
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
  /* DIN 5008: margins left 25 mm, right 20 mm; below, the sender's details on every page, and from
     the second on its number */
  @page {
    size: A4; margin: 20mm 20mm 25mm 25mm;
    @bottom-left { content: ${html.raw(cssText(foot))}; white-space: pre; vertical-align: top; padding-top: 5mm }
    @bottom-right { content: counter(page) " / " counter(pages); vertical-align: top; padding-top: 5mm }
  }
  @page :first { @bottom-right { content: none } }
  /* a payment slip sits on a page of its own, at the bottom, without margins: a QR bill brings its
     size (210 × 105 mm), anything else its own layout */
  @page slip { margin: 0; @bottom-left { content: none } @bottom-right { content: none } }
  @layer invoice {
    /* the address field of DIN 5008 form B, as the common window envelopes (DL, C5/6) have it on the
       left; measured from the sheet's edge, a site moves it for another envelope */
    /* three colours: the text, all that is secondary, every fine rule */
    :root { --window-left: 20mm; --window-top: 45mm; --text: #222; --muted: #888; --rule: #aaa }
    .slip { page: slip; break-before: page; height: 297mm; display: flex; flex-direction: column; justify-content: end }
    .slip > svg { display: block }
    body {
      font-family: Helvetica, Arial, "Nimbus Sans", "Liberation Sans", sans-serif;
      font-size: 9pt; line-height: 1.45; color: var(--text);
    }
    address { font-style: normal; white-space: pre-line }
    /* the page's margin boxes: the foot in small, muted type */
    @page { font: 7pt/1.4 Helvetica, Arial, "Nimbus Sans", "Liberation Sans", sans-serif; color: var(--muted) }
    header { box-sizing: border-box; height: calc(var(--window-top) - 20mm) }
    .logo { max-height: 18mm; max-width: 80mm }
    /* the window: 85 × 45 mm, the sender one small line above a rule, the recipient below (Post, DIN 5008) */
    .head { display: flex; gap: 5mm; height: 45mm }
    .to {
      flex: 0 0 85mm; box-sizing: border-box; margin-inline-start: calc(var(--window-left) - 25mm);
      padding-inline: 5mm; display: grid; grid-template-rows: 17.7mm 27.3mm;
    }
    .return {
      align-self: end; margin: 0 0 3mm; padding-bottom: .5mm; border-bottom: .05mm solid var(--rule);
      font-size: 7pt; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    /* Swiss Post: at least 3 mm between the rule and the recipient; the rule moves up, the address keeps its six lines */
    .to address { font-size: 10pt; line-height: 1.25 }
    /* the information block beside it */
    .meta {
      margin: 5mm 0 0 auto; width: 65mm; align-self: start;
      display: grid; grid-template-columns: auto 1fr; gap: .2em 1.5em;
    }
    .meta div { display: contents }
    .meta dd { margin: 0 }
    h1 { font-size: 1.4em; margin: 8.5mm 0 5mm }
    .preceded { margin: -3mm 0 5mm }
    table { width: 100%; border-collapse: collapse }
    .pos { width: 2.5em }
    .quantity, .price, .rate, .amount { width: 4em }
    /* a long word (a URL) wraps instead of widening the table, which would shrink the whole print */
    th, td { text-align: start; padding: .3em .5em; vertical-align: top; overflow-wrap: anywhere }
    thead th { border-bottom: .1mm solid var(--rule); font-weight: normal }
    tbody td { border-bottom: .05mm solid var(--rule) }
    .n { text-align: end; white-space: nowrap }
    /* the amounts' currency is in the column head and beside Total */
    tbody .currency, tfoot td .currency { display: none }
    tfoot th { text-align: end; font-weight: normal }
    tfoot tr:first-child > * { padding-top: .8em }
    tr.total > * { border-top: .2mm solid; border-bottom: .6mm double; font-weight: bold }
    /* a reminder's sum of all it asks for, where the totals are */
    p.total { margin: .8em 0 0; padding-inline-end: .5em; text-align: end }
    .overdue { margin-bottom: 2em }
    /* the head repeats on every page, the totals only once at the end; a line is not split */
    tfoot { display: table-row-group }
    tr { break-inside: avoid }
    .total { font-weight: bold }
    .text { margin-top: 2em; white-space: pre-line }
    .description { white-space: pre-line }
    /* secondary: smaller where it is beside the main text, and muted */
    .description { font-size: .85em }
    .return, .meta dt, .preceded, thead th, .description, .foot { color: var(--muted) }
    /* printed, the foot is in the page's margin; on screen it closes the sheet */
    .foot { display: none; font-size: 7pt; line-height: 1.4; white-space: pre-line }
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
      main { padding: 20mm 20mm 10mm 25mm; display: flex; flex-direction: column }
      .foot { display: block; margin-top: auto; padding-top: 5mm }
    }
  }
  ${html.raw(css)}
</style>
<main>
<header>${logo ? html`<img class=logo src="${logo}" alt="">` : ""}</header>
<div class=head>
  <div class=to>
    <p class=return>${returnLine(sender, abroad && land(country(sender)))}</p>
    <address>${addressBlock(party, abroad && land(country(party)))}${vat(party)}</address>
  </div>
  <dl class=meta>
    <div class=date><dt>${t`Date`}<dd>${day(invoice.date)}</div>
    ${open && invoice.due ? html.async`<div class=due><dt>${t`Due`}<dd>${day(invoice.due)}</div>` : ""}
    ${invoice.usr_id ? html.async`<div class=customer><dt>${t`Customer number`}<dd>${invoice.usr_id}</div>` : ""}
  </dl>
</div>
<h1>${titleOf(app, invoice, listed)}${invoice.number ? ` ${invoice.number}` : ""}${
  invoice.status === "draft" ? html.async` (${t`draft`})` : ""}</h1>
${invoice.preceded ? html.async`<p class=preceded>${invoice.type === "credit_note"
  ? t`Corrects invoice ${invoice.preceded}`
  : t`Follows pro forma invoice ${invoice.preceded}`}</p>` : ""}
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
<footer class=foot>${foot.join("\n")}</footer>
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

/** The sender in one line, above the recipient in an envelope's window; its country, if any, last. */
function returnLine(o: Record<string, any>, country: string | false) {
  const a = o.address ?? {};
  return [o.legalName || o.name, a.streetAddress, [a.postalCode, a.addressLocality].filter(Boolean).join(" "), country]
    .filter(Boolean).join(" · ");
}

/** Name, contact and postal address, one line each, as the Post asks: street (or post box) second
 *  last, postal code and town last — or the country, if any, written out. */
function addressBlock(o: Record<string, any>, country: string | false) {
  const a = o.address ?? {};
  const town = [a.postalCode, a.addressLocality].filter(Boolean).join(" ");
  const lines = [o.legalName || o.name, o.contact, a.extendedAddress, a.streetAddress, town, a.addressRegion, country];
  return html.join(lines.filter(Boolean), "\n");
}

/** The foot of every page: who sends it, how to reach them, where to pay — what is set of it. */
async function footOf(app: App, sender: Record<string, any>, country: string | false): Promise<string[]> {
  const a = sender.address ?? {};
  const { contact, url } = app.settings.identity;
  const [email, telephone, site] = await Promise.all([contact.email, contact.telephone, url]);
  // the account a QR bill pays to, where the site takes them
  const iban = app.modules.linked("fin.payment.qrbill") && String(await app.settings["fin.payment.qrbill"].iban ?? "");
  const line = (...parts: unknown[]) => parts.filter(Boolean).join(" · ");
  return [
    line(sender.legalName || sender.name, a.streetAddress, [a.postalCode, a.addressLocality].filter(Boolean).join(" "), country),
    line(email, telephone, site && String(site).replace(/^https?:\/\/|\/$/g, "")),
    line(iban && `IBAN ${iban.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ")}`, sender.vatID && `${await app.t`VAT ID`} ${sender.vatID}`),
  ].filter(Boolean);
}

/** Lines as one CSS string, for a page's margin box: escaped, and nothing that closes the style element. */
const cssText = (lines: string[]) =>
  lines.map((l) => `"${l.replace(/[\\"]/g, "\\$&").replace(/</g, "\\3c ")}"`).join(' "\\A" ') || '""';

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

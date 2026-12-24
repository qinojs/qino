import { requestStorage } from "@qino/qino";
import { fromMinor } from "@qino/qino/fin";
import { paid } from "@qino/qino/fin.bank";

import { isQrIban, qrr, scor } from "./reference.ts";

import type { App, Row } from "@qino/qino";
import type { Provider } from "@qino/qino/fin.payment";

// swissqrbill's typings name SVGElement, which deno's server types lack; only the svg string is used
declare global {
  // deno-lint-ignore no-empty-interface
  interface SVGElement {}
}

/** The currencies a QR bill knows. */
const CURRENCIES = new Set(["CHF", "EUR"]);
const LANGUAGES = new Set(["DE", "FR", "IT", "EN"]);

const iban = async (app: App) => String(await app.settings["fin.payment.qrbill"].iban ?? "").replace(/\s+/g, "");

/**
 * The Swiss QR bill: the payer pays by e-banking or at the counter, the bank statement settles it.
 * The reference — a QR reference with a QR-IBAN, else a creditor reference — is the payment's
 * `external_id`, which [fin.bank](../../fin.bank/) matches.
 */
export const paymentProvider: Provider = {
  name: "qrbill",
  label: "QR-bill",

  async methods(app, { currency }) {
    if (!CURRENCIES.has(currency) || !await iban(app)) return [];
    // its official name in each language: QR-Rechnung, QR-facture, QR-fattura
    return [{ name: "", label: await app.t.in("fin.payment.qrbill")`QR-bill` }];
  },

  async start(app, payment, urls) {
    return { redirect: urls.pay, externalId: await referenceOf(app, Number(payment.id)) };
  },

  // What the bank statements said arrived for it; partial transfers add up, and until all is
  // there the slip asks for the rest.
  async sync(app, payment) {
    const arrived = await paid(app, Number(payment.id));
    if (!arrived) return {};
    return { status: arrived >= Number(payment.amount) ? "paid" : "processing", paid: arrived };
  },

  async slip(app, payment) {
    const { SwissQRBill } = await import("swissqrbill/svg"); // only for who shows a slip
    const bill = new SwissQRBill(await billOf(app, payment), { language: language(app) });
    // its standard size where there is room, shrunk to fit where not; the drawing is in mm (96 px/inch)
    bill.instance.viewBox(0, 0, 210 * 96 / 25.4, 105 * 96 / 25.4).attr("style", "max-width:100%; height:auto");
    return bill.toString();
  },
};

/** A QR reference with a QR-IBAN, a creditor reference otherwise. */
const referenceOf = async (app: App, id: number) => isQrIban(await iban(app)) ? qrr(id) : scor(id);

/** The bill's data: we are the creditor (`identity.organization`), the payer — where its address
 *  is complete, as the standard asks — the debtor; else that is left blank, to be filled in by hand. */
async function billOf(app: App, payment: Row) {
  const o = app.settings.identity.organization;
  const a = o.address;
  const [legalName, name, street, zip, city, country, account] = await Promise.all([
    o.legalName, o.name, a.streetAddress, a.postalCode, a.addressLocality, a.addressCountry, iban(app),
  ]).then((values) => values.map((v) => String(v ?? "")));
  const currency = String(payment.currency);
  return {
    // nothing (left) to ask for: the amount is left blank, for the payer to fill in
    amount: Number(payment.amount) > Number(payment.paid)
      ? fromMinor(Number(payment.amount) - Number(payment.paid), currency)
      : undefined,
    currency: currency as "CHF" | "EUR",
    creditor: {
      account,
      name: legalName || name,
      address: street,
      zip,
      city,
      country: country || "CH",
    },
    // a preview has no reference yet: the one its id would get
    reference: String(payment.external_id ?? await referenceOf(app, Number(payment.id))),
    message: payment.description ? String(payment.description) : undefined,
    debtor: debtorOf(payment, country || "CH"),
  };
}

/** The payer as a QR bill's debtor: a structured address, all of it, or none. */
function debtorOf(payment: Row, country: string) {
  const payer = JSON.parse(String(payment.payer ?? "null"));
  const a = payer?.address ?? {};
  if (!payer?.name || !a.streetAddress || !a.postalCode || !a.addressLocality) return;
  // a domestic address names no country: it is the creditor's
  return { name: String(payer.name), address: a.streetAddress, zip: a.postalCode, city: a.addressLocality,
    country: String(a.addressCountry || country).toUpperCase() };
}

/** The slip in the language of the request, else of the site; English where a QR bill has none. */
function language(app: App): "DE" | "FR" | "IT" | "EN" {
  const lang = String(requestStorage.getStore()?.lang ?? app.languages.def).slice(0, 2).toUpperCase();
  return (LANGUAGES.has(lang) ? lang : "EN") as "DE" | "FR" | "IT" | "EN";
}

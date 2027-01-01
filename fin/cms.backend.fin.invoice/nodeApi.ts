import { errMsg } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { searchUsers } from "@qino/qino/cms";
import { fileOf, parseAmount, sourceOf } from "@qino/qino/cms.backend.fin";
import { partyOf } from "@qino/qino/fin";
import {
  attach, cancel, create, creditNote, document, finalize, issue, owed, payerOf, print, refOf, remove, revise, send,
  setSent, update, writeOff,
} from "@qino/qino/fin.invoice";
import { create as pay, record } from "@qino/qino/fin.payment";
import { render } from "@qino/qino/pdf";

import { emailOf } from "./render.ts";

import type { Node } from "@qino/qino/cms";

/** The address fields of the editor (schema.org PostalAddress). */
const ADDRESS = ["streetAddress", "postalCode", "addressLocality", "addressRegion", "addressCountry"];

/** Node access is the permission — whoever may open this backend page may act on invoices. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app;
  const t = app.t;
  if ("users" in vars) return searchUsers(String(vars.users), { all: true });
  const pageUrl = async (params: Record<string, unknown>) => backend.toUrl(await (await node.page()).url(), params);
  try {
    if (vars.create) {
      const { direction, currency } = vars.create as Record<string, string>;
      // ours are invoices or pro forma invoices; received ones invoices
      const type = direction === "proforma" ? "proforma" : "invoice";
      const kind = direction === "in" ? "in" : "out";
      const id = await create(app, { direction: kind, type, currency: currency.toUpperCase(), lines: [] });
      return { ok: true, url: await pageUrl({ id }) };
    }
    // the editor saves as one types, and gets the invoice back as it will be printed
    if (vars.save) {
      const v = vars.save as Record<string, string>;
      const values = valuesOf(v);
      const row = await app.db.row`SELECT type, direction FROM invoice WHERE id = ${Number(v.id)}`;
      // a credit note is typed as what it gives back, stored negative
      if (row?.type === "credit_note")
        for (const line of values.lines) line.quantity = -line.quantity;
      await update(app, Number(v.id), values);
      // a received one has no preview
      return { ok: true, html: row?.direction === "in" ? "" : await document(app, Number(v.id)) };
    }
    // a draft as PDF, to look at: made on request, not kept
    if (vars.pdf) return { ok: true, pdf: (await render(app, await document(app, Number(vars.pdf)))).toBase64() };
    // a user picked as a draft's party: their name, address and language, as editor fields
    if (vars.usr) {
      const u = await app.db.row`SELECT * FROM usr WHERE id = ${Number(vars.usr)}`;
      if (!u) return { ok: false, message: await t`No user` };
      const { name, address } = partyOf(u);
      // every field, an empty one too: what was typed before is replaced
      const empty = Object.fromEntries(ADDRESS.map((key) => [key, ""]));
      return { name, ...empty, ...address, lang: String(u.lang ?? "") };
    }
    // by mail, with its PDF: to the address typed, else to its user's
    if (vars.send) {
      const { id, email } = vars.send as Record<string, string>;
      if (!await send(app, Number(id), { email })) return { ok: false, message: await t`Not sent: no email address` };
      return { ok: true, message: await t`Sent.` };
    }
    // ours alone, never printed: changes once issued too
    if (vars.note) {
      const { id, internalNote } = vars.note as Record<string, string>;
      await update(app, Number(id), { internalNote: internalNote ?? null });
      return { ok: true };
    }
    // when it was sent, by hand: by post, from elsewhere; empty, not yet
    if (vars.sent) {
      const { id, date } = vars.sent as Record<string, string>;
      await setSent(app, Number(id), date || null);
      return { ok: true };
    }
    if (vars.attach) {
      const { id, file } = vars.attach as { id: string; file: { name: string; type: string; data: string } };
      await attach(app, Number(id), await fileOf(app, file));
      return { ok: true };
    }
    const { action, id } = (vars.action ?? {}) as { action?: string; id?: string };
    if (action === "issue") {
      const issued = await issue(app, Number(id));
      const message = `${await t`Issued as`} ${issued?.number ?? ""}.`;
      // ours may go to the customer at once: asked with the address it has now
      const mail = issued?.direction === "out" && app.modules.linked("messaging.email");
      const email = mail ? await emailOf(app, issued) : "";
      return email
        ? { ok: true, ask: `${message} ${await t`Send it to`} ${email}?`, then: { send: { id, email } } }
        : { ok: true, message };
    }
    if (action === "cancel") return { ok: !!await cancel(app, Number(id)), message: await t`Canceled.` };
    if (action === "credit") return { ok: true, url: await pageUrl({ id: await creditNote(app, Number(id)) }) };
    // what a credit note owes, onto the customer's credit: paid out, through the credit provider
    if (action === "tocredit") {
      const note = await app.db.row`SELECT * FROM invoice WHERE id = ${Number(id)}`;
      const owed = Number(note?.paid) - Number(note?.total); // its rest is negative: what we owe
      if (note?.type !== "credit_note" || !note.usr_id || owed <= 0) {
        return { ok: false, message: await t`Nothing owed` };
      }
      const { payOut } = await import("@qino/qino/fin.payment.credit");
      await payOut(app, Number(note.usr_id), {
        amount: owed,
        currency: String(note.currency),
        ref: refOf(Number(id)),
        text: String(note.number ?? ""),
      });
      return { ok: true, message: await t`Put onto the credit.` };
    }
    if (action === "print") return { ok: !!await print(app, Number(id)), message: await t`Printed.` };
    if (action === "remind") {
      const { remind } = await import("@qino/qino/fin.invoice.reminder");
      return { ok: true, url: await pageUrl({ id: await remind(app, [Number(id)]) }) };
    }
    if (action === "hold" || action === "release") {
      await app.db.exec`UPDATE invoice SET remind = ${action === "release"} WHERE id = ${Number(id)}`;
      return { ok: true };
    }
    if (action === "writeOff") return { ok: !!await writeOff(app, Number(id)), message: await t`Written off.` };
    if (action === "finalize") return { ok: true, url: await pageUrl({ id: await finalize(app, Number(id)) }) };
    if (action === "remove") {
      await remove(app, Number(id));
      return { ok: true, url: await pageUrl({}) };
    }
    if (action === "revise") return { ok: true, url: await pageUrl({ id: await revise(app, Number(id)) }) };
    if (vars.request) {
      const { id, method } = vars.request as { id: string; method: string };
      const invoice = await app.db.row`SELECT * FROM invoice WHERE id = ${Number(id)}`;
      if (!invoice) return { ok: false, message: await t`No invoice` };
      const payment = await pay(app, {
        method,
        amount: await owed(app, invoice),
        currency: String(invoice.currency),
        ref: refOf(Number(id)),
        description: `${await t`Invoice`} ${invoice.number ?? ""}`.trim(),
        usrId: invoice.usr_id == null ? undefined : Number(invoice.usr_id),
        payer: payerOf(invoice),
        return: await pageUrl({ id }),
      });
      return { ok: true, message: `${await t`Payment`} #${payment.id}: ${payment.redirect}` };
    }
    if (vars.record) {
      const { id, amount, provider } = vars.record as { id: string; amount: string; provider: string };
      const invoice = await app.db.row`SELECT * FROM invoice WHERE id = ${Number(id)}`;
      if (!invoice) return { ok: false, message: await t`No invoice` };
      const currency = String(invoice.currency);
      // money comes in for our invoices; it goes out for the others, and for a credit note of ours
      const credit = invoice.type === "credit_note";
      await record(app, {
        direction: (invoice.direction === "out") !== credit ? "in" : "out",
        provider: await sourceOf(app, provider),
        amount: amount
          ? parseAmount(amount, currency)
          : credit ? Math.abs(Number(invoice.total) - Number(invoice.paid)) : await owed(app, invoice),
        currency,
        ref: refOf(Number(id)),
      });
      return { ok: true, message: await t`Recorded.` };
    }
    return null;
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

/** The editor's fields as invoice values: lines without a name are empty rows, an emptied
 *  field is cleared. `ref` is not among them: what an invoice is for is set by the code that makes
 *  it, and kept. */
function valuesOf(v: Record<string, string>) {
  const currency = String(v.currency ?? "").toUpperCase();
  const decimal = (value: string) => Number(String(value).replace(",", "."));
  const lines = Object.keys(v).filter((key) => /^name\d+$/.test(key) && v[key]).map((key) => {
    const i = key.slice(4);
    return {
      name: v[key],
      description: v[`description${i}`] || undefined,
      account: v[`account${i}`] || undefined,
      quantity: v[`quantity${i}`] ? decimal(v[`quantity${i}`]) : 1,
      unit: v[`unit${i}`] || undefined,
      price: parseAmount(v[`price${i}`] || 0, currency, { fine: true }),
      taxRate: v[`taxRate${i}`] ? decimal(v[`taxRate${i}`]) : undefined, // empty: the default
      taxCategory: v[`taxCategory${i}`] || undefined, // empty: by the rate
    };
  });
  const address = Object.fromEntries(ADDRESS
    .filter((key) => v[key]).map((key) => [key, key === "addressCountry" ? v[key].toUpperCase() : v[key]]));
  return {
    currency,
    lines,
    taxIncluded: v.taxIncluded === "1",
    party: { name: v.name ?? "", address, ...v.vatID ? { vatID: v.vatID } : {}, ...v.email ? { email: v.email } : {} },
    usrId: Number(v.usrId) || null,
    text: v.text ?? "",
    internalNote: v.internalNote,
    // a field the form has, emptied, clears it; one it lacks leaves it
    date: v.date === undefined ? undefined : v.date || null,
    due: v.due === undefined ? undefined : v.due || null,
    term: v.term === undefined ? undefined : v.term === "" ? null : Number(v.term),
    lang: v.lang || undefined,
    number: v.number,
  };
}

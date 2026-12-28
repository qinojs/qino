import { ApiError, ConflictError, NotFoundError, requestStorage, unixTime } from "@qino/qino";
import { addDays, today } from "@qino/qino/fin";
import { cancel as cancelPayment, create as createPayment, methods, sample, slip } from "@qino/qino/fin.payment";
import { render } from "@qino/qino/pdf";

import { document as htmlOf, inLang, languageOf, mail as mailOf } from "./lib/document.ts";
import { draw } from "./lib/number.ts";
import { CATEGORIES, lineOf, totals } from "./lib/totals.ts";

import type { App, Ctx, DbFile, Row } from "@qino/qino";
import type { Payer } from "@qino/qino/fin.payment";
import type { Line } from "./lib/totals.ts";

export type { Line } from "./lib/totals.ts";
export { CATEGORIES, lineOf, round, totals } from "./lib/totals.ts";

type Type = "invoice" | "credit_note" | "proforma" | "reminder";

/** What an invoice holds. `party` is the other side as printed, shaped like `identity.organization`
 *  (`name`, `legalName`, `contact` — the person it is for, a line of its own —, `address` { `streetAddress`,
 *  `postalCode`, `addressLocality`, `addressCountry` … }, `vatID`, `taxID`, `email` — where it is mailed, before
 *  the user's —; `iban` for one received), kept as it was even if the user changes later. Dates are
 *  `YYYY-MM-DD`; `lang` defaults to the request's language. */
type Values = {
  currency: string;
  lines: Line[];
  taxIncluded?: boolean;
  party?: Record<string, unknown>;
  usrId?: number | null;
  ref?: string;
  text?: string;
  /** Ours alone, never printed; the one value an issued document still takes. `null` clears it. */
  internalNote?: string | null;
  /** `null` clears it again. */
  date?: string | null;
  due?: string | null;
  /** Days to pay; `null` takes the default (`fin.invoice.term`) again. */
  term?: number | null;
  number?: string;
  lang?: string;
  /** What other modules keep with it, e.g. what was read from a received invoice. */
  data?: Record<string, unknown>;
};

/** Run `fn` in a document's language and texts (namespace `fin`), to write onto it what reads as it does. */
export const inLanguage = <T>(app: App, invoice: Row, fn: () => Promise<T>): Promise<T> =>
  inLang(app, languageOf(app, invoice), fn);

/** The `ref` its payments carry. */
export const refOf = (id: number): string => `fin.invoice:${id}`;

/** The invoice a `ref` names, if it names one. */
const idOf = (ref: unknown): number | undefined => {
  const id = Number(String(ref ?? "").split(":")[1]);
  return ref === refOf(id) ? id : undefined;
};

/** Its party as the payer of its payments: a slip prints it. */
export function payerOf(invoice: Row): Payer | undefined {
  const party = JSON.parse(String(invoice.party ?? "null"));
  // a QR bill has one name line: the contact joins it
  const name = [party?.legalName || party?.name, party?.contact].filter(Boolean).join(", ");
  return name ? { name, address: party.address } : undefined;
}

/** What each payment asked for it carries. */
const paymentOf = (invoice: Row) => ({
  currency: String(invoice.currency),
  ref: refOf(Number(invoice.id)),
  description: String(invoice.number ?? ""),
  usrId: invoice.usr_id == null ? undefined : Number(invoice.usr_id),
  payer: payerOf(invoice),
});

/** A new draft. `in` is an invoice received: it keeps the sender's `number`. `listed`: what it lists — a
 *  reminder its overdue invoices, with what is open on each and its level. */
export async function create(
  app: App,
  values: Values & {
    direction?: "in" | "out";
    type?: Type;
    preceding?: number;
    listed?: { id: number; open: number; level: number }[];
  },
): Promise<number> {
  const time = unixTime();
  return app.db.transaction(async () => {
    const id = Number(await app.db.table("invoice").insert({
      direction: values.direction ?? "out",
      type: values.type ?? "invoice",
      preceding: values.preceding ?? null,
      status: "draft",
      currency: values.currency,
      lang: values.lang ?? requestStorage.getStore()?.lang ?? app.languages.def,
      created: time,
      changed: time,
    }));
    await write(app, id, values);
    const listed = app.db.table("invoice_listed");
    for (const item of values.listed ?? []) {
      await listed.insert({ invoice_id: id, listed_id: item.id, open: item.open, level: item.level });
    }
    return id;
  });
}

/** Change a draft; lines, if given, replace the old ones. */
export async function update(app: App, id: number, values: Partial<Values>): Promise<void> {
  await app.db.transaction(async () => {
    const invoice = await get(app, id);
    // an internal note is no part of the document: it changes any time
    const internal = Object.keys(values).every((key) => key === "internalNote");
    if (invoice?.status !== "draft" && !internal) throw new ApiError(400, "fin.invoice: only drafts can be changed");
    await write(app, id, values, invoice);
  });
}

/** The number formats of types with a sequence of their own. */
const FORMATS: Partial<Record<Type, string>> = { proforma: "P{year}-{n}", reminder: "M{year}-{n}" };

/** A type's number format: its setting (`creditNumber` …), its default, else the invoices' (`number`). */
async function formatOf(app: App, type: Type) {
  const s = app.settings["fin.invoice"];
  const own = {
    invoice: undefined, credit_note: s.creditNumber, proforma: s.proformaNumber, reminder: s.reminderNumber,
  };
  return String(await own[type] || FORMATS[type] || await s.number || "{year}-{n}");
}

/**
 * Make a draft owed: `open`. An outgoing one draws its number now — numbers follow the order of
 * issuing, without gaps, each type in its own sequence. The date defaults to today, the due date to
 * the date plus the term — the invoice's own, else `fin.invoice.term`.
 */
export async function issue(app: App, id: number): Promise<Row | undefined> {
  return app.db.transaction(async () => {
    // claimed first: issued twice at once, the second would draw a number too and leave a gap
    const claimed = await app.db.exec`UPDATE invoice SET changed = ${unixTime()} WHERE id = ${id} AND status = 'draft'`;
    const invoice = claimed.affectedRows ? await get(app, id) : undefined;
    if (!invoice) throw new ApiError(400, "fin.invoice: only drafts can be issued");
    const credit = invoice.type === "credit_note";
    if (credit && Number(invoice.total) >= 0) {
      throw new ApiError(400, "fin.invoice: a credit note gives back — its total is below zero");
    }
    // its fee and interest were reckoned on what was open when it was drafted
    if (invoice.type === "reminder" && await app.db.one`SELECT 1 FROM invoice_listed l JOIN invoice i ON i.id = l.listed_id
      WHERE l.invoice_id = ${id} AND (i.status <> 'open' OR i.total - i.paid <> l.open) LIMIT 1`) {
      throw new ApiError(400, await app.t.with("fin", () =>
        app.t`What this reminder lists was paid or changed since. Remove the draft and remind again.`));
    }
    const date = String(invoice.date ?? today());
    const term = invoice.term ?? Number(await app.settings["fin.invoice"].term ?? 30);
    const out = invoice.direction === "out";
    const number = out ? await draw(app, await formatOf(app, invoice.type as Type), date) : invoice.number;
    // a due date given stands; else it follows from the term, which is kept
    // a credit note asks for no payment: no due date, no term
    const fixed = credit ? {} : invoice.due ? { due: invoice.due } : { due: addDays(date, Number(term)), term };
    await app.db.table("invoice").update(id, { number, date, ...fixed, changed: unixTime() });
    return status(app, invoice, "open");
  }).then(async (issued) => {
    if (!issued) return;
    // outside the transaction: a provider may be asked over the network
    if (issued.type === "credit_note") await credit(app, issued);
    else {
      if (!Number(issued.total)) await settle(app, id); // nothing owed of its own: paid as issued
      await ask(app, id).catch((e) => console.error(`fin.invoice: no payment asked for ${id}`, e));
    }
    return get(app, id);
  });
}

/** Ask for what an issued document of ours is owed, by `fin.invoice.method`: its slip (a QR bill) goes with it. */
async function ask(app: App, id: number) {
  const invoice = await get(app, id);
  const method = String(await app.settings["fin.invoice"].method ?? "");
  const amount = invoice ? await owed(app, invoice) : 0;
  if (!method || invoice?.direction !== "out" || amount <= 0) return;
  await createPayment(app, { ...paymentOf(invoice), method, amount, return: "/" });
}

/** What an issued document asks for: what is open on it and on what it lists. A credit note asks for
 *  nothing, nor a pro forma that is done. */
export async function owed(app: App, invoice: Row): Promise<number> {
  if (invoice.type === "credit_note" || ["draft", "canceled"].includes(String(invoice.status))) return 0;
  const listed = Number(await app.db.one`SELECT COALESCE(SUM(i.total - i.paid), 0)
    FROM invoice_listed l JOIN invoice i ON i.id = l.listed_id
    WHERE l.invoice_id = ${invoice.id} AND i.status IN ('open', 'uncollectible')`);
  const own = invoice.status === "paid" ? 0 : Math.max(0, Number(invoice.total) - Number(invoice.paid));
  return own + listed;
}

/** The ways its user may pay what an issued document of ours asks for (`owed`): `method` and `label`. */
export async function methodsOf(app: App, invoice: Row): ReturnType<typeof methods> {
  const amount = invoice.direction === "out" ? await owed(app, invoice) : 0;
  if (amount <= 0) return [];
  return methods(app, {
    amount,
    currency: String(invoice.currency),
    usrId: invoice.usr_id == null ? undefined : Number(invoice.usr_id),
  });
}

/** Start paying what is open, by one of `methodsOf` or just its provider; `redirect` is where the payer goes on. */
export async function pay(ctx: Ctx, invoice: Row, { method, back }: { method: string; back?: string }) {
  const ways = await methodsOf(ctx.app, invoice);
  if (!ways.some((m) => m.method === method || m.method.split(".")[0] === method)) throw new ConflictError("not payable that way");
  // the payer comes back to this site only: the link would otherwise lead anywhere
  const { url, appUrl } = ctx.req, to = URL.parse(back ?? "/", url.href);
  return createPayment(ctx.app, {
    ...paymentOf(invoice),
    method,
    amount: await owed(ctx.app, invoice),
    return: to?.origin === url.origin ? to.href : url.origin + appUrl,
  });
}

/** Where to download it as PDF — the print of an issued one of ours, the original of a received one —,
 *  signed for the session that asks. */
export async function pdfUrl(ctx: Ctx, invoice: Row): Promise<{ name: string; url: string }> {
  if (invoice.status === "draft") throw new ConflictError("a draft has no PDF yet");
  const file = invoice.file_id
    ? await ctx.app.dbFiles.file(Number(invoice.file_id))
    : invoice.direction === "out" ? await print(ctx.app, Number(invoice.id)) : undefined;
  if (!await file?.exists()) throw new NotFoundError("no file");
  // signed for the session that asked: the download needs no other right; at the address it asked
  return { name: file!.name, url: new URL(await file!.url({ grant: "session" }), ctx.req.url.href).href };
}

/** Throw a draft away; it has no number yet, so nothing is skipped. */
export async function remove(app: App, id: number): Promise<void> {
  const invoice = await get(app, id);
  if (invoice?.status !== "draft") throw new ApiError(400, "fin.invoice: only drafts can be removed");
  // through the table: what hangs on it by schema (its lines, a subscription's periods) goes with it
  await app.db.table("invoice").delete(id);
}

/**
 * Correct an issued invoice nobody has paid yet: it is canceled (see `cancel`) and a draft with the
 * same content takes its place, to be changed and issued anew. A received one's draft keeps what
 * was read and a copy of its original: the canceled one keeps its own.
 */
export async function revise(app: App, id: number): Promise<number> {
  const invoice = await get(app, id);
  if (invoice?.status !== "open" || Number(invoice.paid)) {
    throw new ApiError(400, "fin.invoice: only open invoices nothing was paid on can be revised");
  }
  // one transaction: the draft, its copy of the original and the cancel, or nothing
  return app.db.transaction(async () => {
    const draft = await create(app, {
      ...copyOf(invoice, (await lines(app, id)).map(lineOf)),
      direction: invoice.direction === "in" ? "in" : "out",
      // a credit note is revised into a credit note, for the same invoice
      type: invoice.type as Type,
      preceding: invoice.preceding == null ? undefined : Number(invoice.preceding),
      text: invoice.text == null ? undefined : String(invoice.text),
      internalNote: invoice.internal_note == null ? undefined : String(invoice.internal_note),
      term: invoice.term == null ? undefined : Number(invoice.term),
      number: invoice.direction === "in" ? String(invoice.number ?? "") || undefined : undefined,
      data: invoice.data ? JSON.parse(String(invoice.data)) : undefined,
    });
    // a row of its own on the same content: replacing it in the draft leaves the canceled one's
    const original = invoice.direction === "in" && invoice.file_id
      ? await (await app.dbFiles.file(Number(invoice.file_id))).exists()
      : undefined;
    if (original) await attach(app, draft, await original.clone());
    await cancel(app, id);
    return draft;
  });
}

/** Withdraw an invoice: one of ours that went out by a credit note over all of it (MWSTG 27 IV), anything
 *  else is `canceled`; its number stays used. */
export async function cancel(app: App, id: number): Promise<Row | undefined> {
  const invoice = await get(app, id);
  if (!invoice || invoice.status === "canceled" || invoice.status === "credited") return invoice;
  const revoked = invoice.sent && invoice.direction === "out" && Number(invoice.total)
    && ["invoice", "reminder"].includes(String(invoice.type)) && invoice.status !== "draft";
  if (revoked) {
    const credited = await app.db.one`SELECT 1 FROM invoice
      WHERE preceding = ${id} AND type = 'credit_note' AND status IN ('open', 'paid') LIMIT 1`;
    if (credited) throw new ApiError(400, "fin.invoice: partly credited already — take back the rest by a credit note");
    await issue(app, await creditNote(app, id));
    return get(app, id);
  }
  const canceled = await status(app, invoice, "canceled");
  await withdraw(app, id);
  // a credit note taken back no longer counts on its invoice
  if (invoice.type === "credit_note") {
    await app.db.exec`DELETE FROM invoice_settlement WHERE credit_id = ${id}`;
    await settle(app, Number(invoice.preceding));
  }
  return canceled;
}

/** Give up what is left on an open invoice of ours: `uncollectible`. Money that comes after all settles it. */
export async function writeOff(app: App, id: number): Promise<Row | undefined> {
  const invoice = await get(app, id);
  const claims = ["invoice", "reminder"].includes(String(invoice?.type));
  if (invoice?.status !== "open" || invoice.direction !== "out" || !claims) {
    throw new ApiError(400, "fin.invoice: only open invoices of ours are written off");
  }
  return status(app, invoice, "uncollectible");
}

/** Turn an issued pro forma into its invoice, dated `date` (when its money came: MWSTG 40 I c) or today; the
 *  pro forma is done (`paid`). Resolves with the invoice, asked again with the same one. */
export async function finalize(app: App, id: number, { date }: { date?: string } = {}): Promise<number> {
  const proforma = await get(app, id);
  if (proforma?.type !== "proforma" || proforma.status === "draft" || proforma.status === "canceled") {
    throw new ApiError(400, "fin.invoice: only issued pro forma invoices are finalized");
  }
  const made = await successor(app, id);
  if (made) return made;
  const draft = await create(app, {
    ...copyOf(proforma, (await lines(app, id)).map(lineOf)),
    type: "invoice",
    preceding: id,
    text: proforma.text == null ? undefined : String(proforma.text),
    internalNote: proforma.internal_note == null ? undefined : String(proforma.internal_note),
    term: proforma.term == null ? undefined : Number(proforma.term),
    date: date ?? today(),
  });
  await issue(app, draft);
  await status(app, proforma, "paid");
  return draft;
}

/** The invoice a pro forma became. */
const successor = async (app: App, id: number) => {
  const found = await app.db.one`SELECT id FROM invoice
    WHERE preceding = ${id} AND type = 'invoice' AND status <> 'canceled' ORDER BY id LIMIT 1`;
  return found == null ? undefined : Number(found);
};

/** The document as HTML in its language — the default layout; a site with its own passes its HTML
 *  to `print`. The slip of each open payment for it (a QR bill) is appended. */
export async function document(app: App, id: number): Promise<string> {
  const invoice = await get(app, id);
  if (!invoice) throw new NotFoundError(`fin.invoice: no invoice ${id}`);
  const open = await app.db.col`
    SELECT id FROM payment WHERE ref = ${refOf(id)} AND status IN ('pending', 'processing') ORDER BY id`;
  const method = String(await app.settings["fin.invoice"].method ?? "");
  // a draft has no payment yet: it shows the slip it will get, or says where it will be; a credit
  // note asks for nothing
  const promised = invoice.status === "draft" && method && invoice.direction === "out"
    && invoice.type !== "credit_note";
  const listed = await listedOf(app, id);
  // made in the document's language, so the slips speak it too
  const slips = async () => promised
    ? [await sample(app, method, {
      amount: Number(invoice.total) + listed.reduce((sum, row) => sum + Number(row.open), 0),
      currency: String(invoice.currency),
      payer: payerOf(invoice),
    })
      ?? `<p>${await app.t`The payment slip is added when the invoice is issued.`}</p>`]
    : (await Promise.all(open.map((payment) => slip(app, Number(payment))))).filter((s) => s != null);
  // a credit note names the invoice it corrects, an invoice the pro forma it follows
  const preceded = invoice.preceding
    ? await app.db.one`SELECT number FROM invoice WHERE id = ${invoice.preceding}`
    : undefined;
  return htmlOf(app, { ...invoice, preceded }, await lines(app, id), listed, slips);
}

/** What a document lists, as it was then: number, dates, what was open and its level. */
export const listedOf = (app: App, id: number): Promise<Row[]> => app.db.query`
  SELECT i.id, i.number, i.date, i.due, l.open, l.level FROM invoice_listed l JOIN invoice i ON i.id = l.listed_id
  WHERE l.invoice_id = ${id} ORDER BY i.due, i.id`;

/** Print it to a PDF kept as its file. Printing again replaces it until it went out (`sent`, OR 958f).
 *  Only its user (`usr_id`) may download it. */
export async function print(app: App, id: number, { html }: { html?: string } = {}): Promise<DbFile> {
  const invoice = await get(app, id);
  if (!invoice || invoice.status === "draft") throw new ApiError(400, "fin.invoice: only issued invoices are printed");
  // a received invoice's file is the original, the receipt: it is never replaced by a print
  if (invoice.direction === "in") throw new ApiError(400, "fin.invoice: a received invoice keeps its original");
  if (invoice.sent && invoice.file_id) throw new ApiError(400, "fin.invoice: it went out — its PDF stays as sent");
  const bytes = await render(app, html ?? await document(app, id));
  const name = `${String(invoice.number || id).replace(/[^\w.-]+/g, "_")}.pdf`;
  const pdf = await app.dbFiles.add(new File([bytes], name, { type: "application/pdf" }));
  await app.db.table("invoice").update(id, { file_id: pdf.id, changed: unixTime() });
  await release(app, invoice.file_id);
  return pdf;
}

/** A draft credit note for an issued invoice or reminder of ours: its lines, to be cut down to what
 *  is given back. Issued, it counts on the invoice as paid. */
export async function creditNote(app: App, id: number): Promise<number> {
  const invoice = await get(app, id);
  const issued = ["open", "paid", "uncollectible"].includes(String(invoice?.status));
  if (!["invoice", "reminder"].includes(String(invoice?.type)) || invoice?.direction !== "out" || !issued) {
    throw new ApiError(400, "fin.invoice: credit notes are for issued invoices of ours");
  }
  // what it gives back: the lines negative, to be cut down
  const given = (await lines(app, id)).map((row) => ({ ...lineOf(row), quantity: -Number(row.quantity) }));
  return create(app, { ...copyOf(invoice, given), type: "credit_note", preceding: id });
}

/** What a draft made from an invoice takes over — currency, party, user, ref, language — with `lines`. */
const copyOf = (invoice: Row, lines: Line[]) => ({
  currency: String(invoice.currency),
  lines,
  taxIncluded: !!invoice.tax_included,
  party: JSON.parse(String(invoice.party || "{}")) ?? undefined,
  usrId: invoice.usr_id == null ? undefined : Number(invoice.usr_id),
  ref: invoice.ref == null ? undefined : String(invoice.ref),
  lang: String(invoice.lang ?? "") || undefined,
});

/**
 * The mail an issued document is sent with — subject, text and its PDF, in its language — for any
 * channel to deliver (`messaging.email`). Printed first if it has no PDF yet.
 */
export async function mail(app: App, id: number) {
  const invoice = await get(app, id);
  if (!invoice || invoice.status === "draft" || invoice.direction !== "out") {
    throw new ApiError(400, "fin.invoice: only issued invoices are sent");
  }
  const pdf = invoice.file_id ? await app.dbFiles.file(Number(invoice.file_id)) : await print(app, id);
  return mailOf(app, { ...invoice, owed: await owed(app, invoice) }, pdf, await listedOf(app, id));
}

/**
 * Send it with its PDF (`messaging.email`): to `email`, else its party's, else its user. The first time
 * it reaches someone is when it was `sent`. Resolves whether it did.
 */
export async function send(app: App, id: number, { email }: { email?: string } = {}): Promise<boolean> {
  const invoice = await get(app, id);
  email ||= JSON.parse(String(invoice?.party ?? "null"))?.email;
  const to = email ? { email } : invoice?.usr_id ? { usr: Number(invoice.usr_id) } : undefined;
  if (!to || !app.modules.linked("messaging.email")) return false;
  const messaging = await import("@qino/qino/messaging.email");
  if (!await messaging.send(app, to, await mail(app, id))) return false;
  await app.db.exec`UPDATE invoice SET sent = ${today()} WHERE id = ${id} AND sent IS NULL`;
  return true;
}

/** Say when it was sent — by post, from elsewhere — or `null`: not yet. */
export async function setSent(app: App, id: number, date: string | null): Promise<void> {
  if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "dates are YYYY-MM-DD");
  await app.db.exec`UPDATE invoice SET sent = ${date}, changed = ${unixTime()} WHERE id = ${id}`;
}

/**
 * Keep the original a received invoice came as — the receipt, kept unchanged. A draft may get
 * another one; an issued invoice only one where it has none yet, so what was booked stays.
 */
export async function attach(app: App, id: number, file: DbFile): Promise<Row | undefined> {
  const invoice = await get(app, id);
  if (!invoice) throw new NotFoundError(`fin.invoice: no invoice ${id}`);
  if (invoice.status !== "draft" && invoice.file_id) throw new ApiError(400, "fin.invoice: an issued invoice keeps its file");
  await app.db.table("invoice").update(id, { file_id: file.id, changed: unixTime() });
  await release(app, invoice.file_id);
  return get(app, id);
}

/** Its lines, in order. */
export const lines = (app: App, id: number): Promise<Row[]> =>
  app.db.query`SELECT * FROM invoice_line WHERE invoice_id = ${id} ORDER BY sort, id`;

/** Spread what a payment moved: to the document its `ref` names — a reminder's fees first (OR 85) —, then
 *  to what it lists, oldest due first (OR 87); each up to its open amount, the rest to the named one. */
export async function allocate(app: App, payment: Row): Promise<void> {
  const before = await app.db.col`SELECT invoice_id FROM invoice_settlement WHERE payment_id = ${payment.id}`;
  await app.db.exec`DELETE FROM invoice_settlement WHERE payment_id = ${payment.id}`;
  const moved = Number(payment.paid) - Number(payment.refunded);
  let invoice = await get(app, idOf(payment.ref) ?? 0);
  if (invoice?.type === "proforma" && invoice.status !== "draft") {
    const id = Number(invoice.id);
    const made = await successor(app, id)
      ?? (moved > 0 ? await finalize(app, id, { date: payment.date as string }) : 0);
    invoice = made ? await get(app, made) : undefined;
  }
  const shares = new Map<number, number>();
  // money goes to whom it is owed: in for what is owed to us, out for what we owe — a received
  // invoice, our credit note (below zero)
  const sign = Number(invoice?.total) < 0 ? -1 : 1;
  const inward = invoice && (invoice.direction === "out") === sign > 0;
  if (invoice && moved && payment.direction === (inward ? "in" : "out")) {
    // paid ones too: one this very payment paid before keeps its share; what is open caps each
    const listed = await app.db.query`SELECT i.* FROM invoice_listed l JOIN invoice i ON i.id = l.listed_id
      WHERE l.invoice_id = ${invoice.id} AND i.status IN ('open', 'paid', 'uncollectible') ORDER BY i.due, i.id`;
    let rest = moved;
    for (const target of listed.length ? [invoice, ...listed] : []) {
      const share = Math.min(rest, Math.max(0, await openOf(app, target)));
      if (share > 0) shares.set(Number(target.id), share);
      rest -= share;
    }
    shares.set(Number(invoice.id), (shares.get(Number(invoice.id)) ?? 0) + rest);
    const table = app.db.table("invoice_settlement");
    for (const [id, share] of shares) {
      await table.insert({ invoice_id: id, payment_id: payment.id, amount: sign * share });
    }
  }
  for (const id of new Set([...before.map(Number), ...shares.keys()])) await settle(app, id);
}

/** A credit note takes off its invoice what is open there; the rest it owes, until paid back. */
async function credit(app: App, note: Row) {
  const invoice = await get(app, Number(note.preceding));
  const share = invoice ? Math.min(-Number(note.total), Math.max(0, await openOf(app, invoice))) : 0;
  if (share > 0) {
    await app.db.table("invoice_settlement").insert({ invoice_id: invoice!.id, credit_id: note.id, amount: share });
  }
  if (invoice) await settle(app, Number(invoice.id));
  await settle(app, Number(note.id));
}

/** The statuses `settle` decides between. */
const SETTLING = ["open", "paid", "credited", "uncollectible"];

/** What settles a document, in its sign: what it got less what it gave (a credit note to its invoice). */
const settledOf = (app: App, id: number) => app.db.one`
  SELECT COALESCE(SUM(CASE WHEN invoice_id = ${id} THEN amount ELSE -amount END), 0) FROM invoice_settlement
  WHERE invoice_id = ${id} OR credit_id = ${id}`.then(Number);

/** What is open on a document by what settles it. */
const openOf = async (app: App, invoice: Row) => Number(invoice.total) - await settledOf(app, Number(invoice.id));

/** Take over what settles it as `paid`, whatever the payments' status; settled once that reaches the
 *  total, reopened below it. Safe to call any time. */
async function settle(app: App, id: number): Promise<Row | undefined> {
  const invoice = await get(app, id);
  if (!invoice) return;
  const paid = await settledOf(app, id);
  await app.db.exec`UPDATE invoice SET paid = ${paid}, changed = ${unixTime()} WHERE id = ${id}`;
  // a pro forma is done by its invoice, not by money; drafts and canceled ones keep their status
  if (invoice.type === "proforma" || !SETTLING.includes(String(invoice.status))) return get(app, id);
  const total = Number(invoice.total);
  const settled = total < 0 ? paid <= total : paid >= total;
  // settled by credit notes alone, no money came: `credited`, never `paid`
  const credited = settled && total > 0 && Number(await app.db.one`SELECT COALESCE(SUM(amount), 0)
    FROM invoice_settlement WHERE invoice_id = ${id} AND payment_id IS NOT NULL`) <= 0;
  const unsettled = invoice.status === "uncollectible" ? "uncollectible" : "open";
  const fresh = await status(app, invoice, credited ? "credited" : settled ? "paid" : unsettled);
  // settled another way: what still waits for it asks for nothing owed
  if (fresh?.status === "paid" || fresh?.status === "credited") await withdraw(app, id);
  return fresh;
}

/** Withdraw what still waits (a QR bill) for a document, or for a reminder listing it, once that asks for nothing. */
async function withdraw(app: App, id: number) {
  const listing = await app.db.col`SELECT invoice_id FROM invoice_listed WHERE listed_id = ${id}`;
  for (const doc of [id, ...listing.map(Number)]) {
    const invoice = await get(app, doc);
    if (!invoice || invoice.type === "credit_note" || await owed(app, invoice) > 0) continue;
    const waiting = await app.db.col`SELECT id FROM payment WHERE ref = ${refOf(doc)} AND status = 'pending'`;
    for (const payment of waiting) await cancelPayment(app, Number(payment));
  }
}

const get = (app: App, id: number): Promise<Row | undefined> => app.db.row`SELECT * FROM invoice WHERE id = ${id}`;

/** Remove a file the invoice no longer holds — unless something still uses it: an entry's receipt. */
async function release(app: App, id: unknown) {
  const file = id ? await app.dbFiles.file(Number(id)) : undefined;
  if (file && !await file.used()) await file.remove().catch(() => {});
}

/** Change the status; conditional on the one read, so a change fires `invoice:status` once. */
async function status(app: App, invoice: Row, to: string): Promise<Row | undefined> {
  const changed = to === invoice.status ? undefined : await app.db.exec`
    UPDATE invoice SET status = ${to}, changed = ${unixTime()}
    WHERE id = ${invoice.id} AND status = ${invoice.status}`;
  const fresh = await get(app, Number(invoice.id));
  if (changed?.affectedRows) await app.fire("invoice:status", { invoice: fresh, previous: invoice.status });
  return fresh;
}

/** Store the fields given and, with lines, the lines and the totals. */
async function write(app: App, id: number, values: Partial<Values>, invoice?: Row) {
  if (values.currency != null && !/^[A-Z]{3}$/.test(values.currency)) {
    throw new ApiError(400, "currency must be an ISO 4217 code");
  }
  for (const date of [values.date, values.due]) {
    if (date != null && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "dates are YYYY-MM-DD");
  }
  const fields: Record<string, unknown> = { changed: unixTime() };
  if (values.currency != null) fields.currency = values.currency;
  if (values.taxIncluded != null) fields.tax_included = values.taxIncluded;
  if (values.party != null) fields.party = JSON.stringify(values.party);
  if (values.data != null) fields.data = JSON.stringify(values.data);
  if (values.usrId !== undefined) fields.usr_id = values.usrId;
  if (values.internalNote !== undefined) fields.internal_note = values.internalNote?.trim() || null;
  for (const key of ["ref", "text", "date", "due", "number", "lang", "term"] as const) {
    if (values[key] !== undefined) fields[key] = values[key];
  }
  const taxIncluded = values.taxIncluded ?? !!invoice?.tax_included;
  const stored = values.lines ?? (values.taxIncluded == null ? undefined : (await lines(app, id)).map(lineOf));
  // a line without a rate takes the default one (fin.invoice.taxRate); without a category it is
  // taxed normally (S), or not subject to tax (O) where it has no rate
  const rate = Number(await app.settings["fin.invoice"].taxRate) || 0;
  const given = stored?.map((line) => {
    const taxRate = line.taxRate ?? rate;
    return { ...line, taxRate, taxCategory: line.taxCategory ?? (taxRate ? "S" : "O") };
  });
  if (given) {
    for (const line of given) {
      if (![line.price, line.quantity ?? 1, line.taxRate].every(Number.isFinite)) {
        throw new ApiError(400, "price, quantity and taxRate must be numbers");
      }
      if (!CATEGORIES.includes(line.taxCategory)) throw new ApiError(400, `taxCategory is one of ${CATEGORIES.join(", ")}`);
    }
    const sum = totals(given, taxIncluded);
    Object.assign(fields, { net: sum.net, tax: sum.tax, total: sum.total });
    await app.db.exec`DELETE FROM invoice_line WHERE invoice_id = ${id}`;
    const table = app.db.table("invoice_line");
    for (const [sort, line] of given.entries()) {
      await table.insert({
        invoice_id: id,
        sort,
        name: line.name,
        description: line.description || null,
        quantity: line.quantity ?? 1,
        unit: line.unit ?? null,
        price: line.price,
        tax_rate: line.taxRate,
        tax_category: line.taxCategory,
        account: line.account || null, // kept where fin.accounting adds the column
        amount: sum.amounts[sort],
      });
    }
  }
  await app.db.table("invoice").update(id, fields);
}

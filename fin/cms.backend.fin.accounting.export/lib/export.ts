// The export lives in this page for now; once something else needs it — an API, a schedule — it
// moves into a module of its own (fin.accounting.export).
import { fs } from "@qino/qino";
import { fromMinor, mainCurrency } from "@qino/qino/fin";
import { balances } from "@qino/qino/fin.accounting";
import { currency as currencies } from "@qino/qino/locale.currency";

import type { App } from "@qino/qino";

const ENCODER = new TextEncoder();

/** A CSV field: quoted where it has to be. Semicolons, as spreadsheets in most of Europe expect. */
const field = (value: unknown) => {
  const text = String(value ?? "");
  return /[;"\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
/** Rows as CSV, with a byte order mark so a spreadsheet reads UTF-8 as such. */
const csv = (rows: unknown[][]) => "﻿" + rows.map((row) => row.map(field).join(";")).join("\r\n") + "\r\n";

/** A file name that is safe in an archive. */
const safe = (name: string) => name.replace(/[^\w.-]+/g, "_");

/**
 * The books of a period for the fiduciary, as a ZIP: `journal.csv` — one row per entry line,
 * debit and credit apart —, `balances.csv` — every account with its balance, income and
 * expense as before the closing —, and the receipts under `receipts/`, named by their entry. Any
 * bookkeeping software or spreadsheet reads it.
 */
export async function exportBooks(app: App, { from, to }: { from: string; to: string }): Promise<Uint8Array> {
  const [book, lines, receiptRows, accts, flows] = await Promise.all([
    mainCurrency(app).then((c) => c ?? ""),
    app.db.query`
      SELECT e.id, e.date, e.text, e.currency, e.ref, e.reverses, a.number, a.name, l.amount, l.tax_code
      FROM accounting_entry e JOIN accounting_entry_line l ON l.entry_id = e.id
      JOIN accounting_account a ON a.id = l.account_id
      WHERE e.date >= ${from} AND e.date <= ${to} ORDER BY e.date, e.id, l.id`,
    app.db.query`SELECT f.entry_id, f.file_id FROM accounting_entry_file f
      JOIN accounting_entry e ON e.id = f.entry_id WHERE e.date >= ${from} AND e.date <= ${to}`,
    balances(app, { from, to }),
    balances(app, { from, to, closings: false }),
  ]);
  // each in its own currency's decimals: an entry may be in another than the book's; without one, as stored
  const amount = (minor: number, code: string) =>
    !minor ? "" : code ? fromMinor(minor, code).toFixed(currencies.decimals(code)) : String(minor);
  const files: Record<string, Uint8Array> = {};
  const receipts = new Map<number, string[]>();
  for (const row of receiptRows) {
    const file = await app.dbFiles.file(Number(row.file_id)).catch(() => undefined);
    if (!file || !await file.exists()) continue;
    let name = `receipts/${row.entry_id}-${safe(file.name || `file-${file.id}`)}`;
    if (name in files) name = `receipts/${row.entry_id}-${file.id}-${safe(file.name)}`; // same name twice
    files[name] = await fs.bytes(file.path);
    receipts.getOrInsertComputed(Number(row.entry_id), () => []).push(name);
  }
  files["journal.csv"] = ENCODER.encode(csv([
    ["Date", "Entry", "Text", "Account", "Account name", "Debit", "Credit", "Tax code", "Currency", "Reference",
      "Reverses", "Receipts"],
    ...lines.map((row) => [
      row.date, row.id, row.text, row.number, row.name,
      amount(Math.max(Number(row.amount), 0), String(row.currency)),
      amount(Math.max(-Number(row.amount), 0), String(row.currency)),
      row.tax_code, row.currency, row.ref, row.reverses, receipts.get(Number(row.id))?.join(" ") ?? "",
    ]),
  ]));
  files["balances.csv"] = ENCODER.encode(csv([
    ["Account", "Name", "Type", "Balance"],
    ...accts.map((a, i) => a.type === "income" || a.type === "expense" ? flows[i] : a)
      .map((a) => [a.number, a.name, a.type, amount(Number(a.balance), book)]),
  ]));
  const { zipSync } = await import("fflate"); // only for who exports
  return zipSync(files);
}

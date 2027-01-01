import { AccessError, getCtx, NotFoundError, sql } from "@qino/qino";
import { methodsOf, pay, pdfUrl } from "@qino/qino/fin.invoice";

import type { Node } from "@qino/qino/cms";

/** The invoices issued to the signed-in user, not those received from them: without more the list, else a step on one of them. */
export default async function ({ app }: Node, vars: { pdf?: number; methods?: number; pay?: number; method?: string; back?: string }) {
  const ctx = getCtx();
  if (!ctx.userId) throw new AccessError();
  const own = sql`usr_id = ${ctx.userId} AND direction = 'out' AND status <> 'draft'`;
  const id = Number(vars.pdf ?? vars.methods ?? vars.pay ?? 0);
  if (!id) {
    return app.db.query`SELECT id, type, direction, number, date, due, currency, total, paid, status
      FROM invoice WHERE ${own} ORDER BY id DESC LIMIT 100`;
  }
  const invoice = await app.db.row`SELECT * FROM invoice WHERE id = ${id} AND ${own}`;
  if (!invoice) throw new NotFoundError(`no invoice ${id}`);
  if (vars.pdf) return pdfUrl(ctx, invoice);
  if (vars.methods) return methodsOf(app, invoice);
  return pay(ctx, invoice, { method: String(vars.method), back: vars.back });
}

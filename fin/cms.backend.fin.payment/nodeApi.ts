import { errMsg } from "@qino/qino";
import { parseAmount, sourceOf, statusName } from "@qino/qino/cms.backend.fin";
import { cancel, record, refund, sync } from "@qino/qino/fin.payment";

import type { Node } from "@qino/qino/cms";

/** Node access is the permission — whoever may open this backend page may act on payments. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app;
  const t = app.t;
  try {
    if (vars.sync) {
      const row = await sync(app, Number(vars.sync));
      return { ok: true, message: `${await t`The provider says`}: ${row?.status}` };
    }
    if (vars.cancel) {
      const row = await cancel(app, Number(vars.cancel));
      const ok = row?.status === "canceled";
      return { ok, message: ok ? await t`Canceled.` : await statusName(app, row?.status) };
    }
    if (vars.refund) {
      const { id, amount } = vars.refund as { id: string; amount: string };
      const currency = await app.db.one`SELECT currency FROM payment WHERE id = ${Number(id)}`;
      if (currency == null) return { ok: false, message: await t`No payment` };
      await refund(app, Number(id), amount ? parseAmount(amount, String(currency)) : undefined);
      return { ok: true, message: await t`Paid back.` };
    }
    if (vars.record) {
      const v = vars.record as Record<string, string>;
      const currency = String(v.currency ?? "").toUpperCase();
      const id = await record(app, {
        direction: v.direction === "out" ? "out" : "in",
        provider: await sourceOf(app, v.provider),
        amount: parseAmount(v.amount, currency),
        currency,
        ref: v.ref || undefined,
        description: v.description || undefined,
      });
      return { ok: true, message: `${await t`Recorded as payment`} #${id}` };
    }
    return null;
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

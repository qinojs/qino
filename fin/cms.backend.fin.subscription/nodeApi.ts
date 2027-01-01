import { errMsg } from "@qino/qino";
import { searchUsers } from "@qino/qino/cms";
import { parseAmount } from "@qino/qino/cms.backend.fin";
import { mainCurrency } from "@qino/qino/fin";
import { bill, cancel, plan, plans, remove, removePlan, subscribe, update } from "@qino/qino/fin.subscription";

import type { Node } from "@qino/qino/cms";

/** The terms typed: price, currency, tax, period — empty ones `null`, to take the plan's. A price
 *  typed without a currency is read in `fallbackCurrency`'s decimals. */
function termsOf(v: Record<string, string>, fallbackCurrency = "") {
  const currency = String(v.currency ?? "").toUpperCase();
  const decimal = (value: string) => Number(value.replace(",", "."));
  return {
    price: v.price ? parseAmount(v.price, currency || fallbackCurrency) : null,
    currency: currency || null,
    taxRate: v.taxRate ? decimal(v.taxRate) : null,
    unit: v.unit === "month" || v.unit === "year" ? v.unit : null,
    count: Number(v.count) || null,
  } as const;
}

/** Node access is the permission — whoever may open this page may keep subscriptions. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app;
  const t = app.t;
  if ("users" in vars) return searchUsers(String(vars.users), { all: true });
  // the plan's currency, for a price typed without one; else the main one
  const currencyOf = async (planId: unknown) =>
    String((await plans(app)).find((p) => Number(p.id) === Number(planId))?.currency ?? await mainCurrency(app) ?? "");
  try {
    if (vars.subscribe) {
      const v = vars.subscribe as Record<string, string>;
      await subscribe(app, {
        usrId: Number(v.usrId),
        planId: Number(v.planId) || null,
        name: v.name,
        description: v.description || null,
        ...termsOf(v, await currencyOf(v.planId)),
        start: v.start,
      });
      return { ok: true };
    }
    if (vars.update) {
      const v = vars.update as Record<string, string>;
      await update(app, Number(v.id), {
        planId: Number(v.planId) || null,
        name: v.name,
        description: v.description || null,
        ...termsOf(v, await currencyOf(v.planId)),
        ...v.start ? { start: v.start } : {}, // locked once billed: not sent then
        end: v.end || null,
      });
      return { ok: true, message: await t`Saved.` };
    }
    if (vars.plan) {
      const v = vars.plan as Record<string, string>;
      const terms = termsOf(v);
      if (terms.price == null || !terms.currency) {
        return { ok: false, message: await t`A plan needs a price and currency.` };
      }
      await plan(app, {
        id: Number(v.id) || undefined,
        name: v.name,
        description: v.description || null,
        price: terms.price,
        currency: terms.currency,
        taxRate: terms.taxRate,
        unit: terms.unit ?? "year",
        count: terms.count ?? 1,
      });
      return { ok: true };
    }
    if (vars.removePlan) {
      if (!await removePlan(app, Number(vars.removePlan))) {
        return { ok: false, message: await t`It has subscriptions.` };
      }
      return { ok: true };
    }
    if (vars.cancel) {
      await cancel(app, Number(vars.cancel));
      return { ok: true, message: await t`Ends with the period under way.` };
    }
    if (vars.remove) {
      if (!await remove(app, Number(vars.remove))) {
        return { ok: false, message: await t`It was billed already: cancel it instead.` };
      }
      return { ok: true };
    }
    if (vars.bill) {
      const ids = await bill(app);
      return { ok: true, message: `${ids.length} ${await t`invoices`}` };
    }
    return null;
  } catch (e) {
    return { ok: false, message: errMsg(e) };
  }
}

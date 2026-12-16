import { AccessError, getCtx, NotFoundError } from "@qino/qino";
import { cancel, subscriptions } from "@qino/qino/fin.subscription";

import type { Node } from "@qino/qino/cms";

/** The signed-in user's own subscriptions; `cancel` ends one of them with the period under way. */
export default async function ({ app }: Node, vars: { cancel?: number }) {
  const { userId } = getCtx();
  if (!userId) throw new AccessError();
  const own = await subscriptions(app, userId);
  if (!vars.cancel) {
    return own.map(({ id, label, detail, amount, currencyCode, unit, count, next, end_date }) =>
      ({ id, label, detail, amount, currencyCode, unit, count, next, end_date }));
  }
  const id = Number(vars.cancel);
  if (!own.some((sub) => Number(sub.id) === id)) throw new NotFoundError(`no subscription ${id}`);
  await cancel(app, id);
  return { ok: true };
}

import { AccessError, getCtx } from "@qino/qino";
import { billed } from "@qino/qino/fin.hosting";

import type { Node } from "@qino/qino/cms";

/** The signed-in user's own domains, each with what it is billed by. */
export default async function ({ app }: Node) {
  const { userId } = getCtx();
  if (!userId) throw new AccessError();
  return (await billed(app, userId)).map(({ name, alias_of, subscriptions }) => ({
    name,
    alias_of,
    subscriptions: subscriptions.map(({ label, amount, currencyCode, unit, count, next, end_date }) =>
      ({ label, amount, currencyCode, unit, count, next, end_date })),
  }));
}

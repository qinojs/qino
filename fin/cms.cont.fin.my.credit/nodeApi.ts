import { AccessError, getCtx } from "@qino/qino";
import { credit } from "@qino/qino/fin.payment.credit";

import type { Node } from "@qino/qino/cms";

/** The signed-in user's own credit: the balance per currency, and what moved. */
export default async function ({ app }: Node) {
  const { userId } = getCtx();
  if (!userId) throw new AccessError();
  const { balances, moves } = await credit(app, userId);
  return { balances, moves: moves.map(({ created, amount, currency, text }) => ({ created, amount, currency, text })) };
}

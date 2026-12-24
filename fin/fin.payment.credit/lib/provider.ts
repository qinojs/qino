import { refOf } from "@qino/qino/fin.payment";

import { add, balance } from "../mod.ts";

import type { App, Row } from "@qino/qino";
import type { Provider } from "@qino/qino/fin.payment";

const book = (app: App, payment: Row, amount: number) => add(app, Number(payment.usr_id), {
  amount,
  currency: String(payment.currency),
  text: String(payment.description ?? ""),
  ref: refOf(Number(payment.id)),
});

/** Paying with credit: offered to a user who has enough, paid at once from the balance. */
export const paymentProvider: Provider = {
  name: "credit",
  label: "Credit",

  async methods(app, { amount, currency, usrId }) {
    if (!usrId || await balance(app, usrId, currency) < amount) return [];
    return [{ name: "", label: "Credit" }];
  },

  async start(app, payment, urls) {
    if (!payment.usr_id) throw new Error("fin.payment.credit: whose credit? The payment has no user");
    const amount = Number(payment.amount);
    await book(app, payment, -amount);
    return { status: "paid", paid: amount, redirect: urls.back };
  },

  // nothing outside to ask: what the balance gave is paid
  sync: async () => ({}),

  async refund(app, payment, amount) {
    await book(app, payment, amount);
    return {};
  },
};

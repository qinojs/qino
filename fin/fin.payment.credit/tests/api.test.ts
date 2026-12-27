import { test } from "node:test";
import { invoke } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import { api } from "../api.ts";

test("credit is a superuser's: a user reads not even their own", async () => {
  await withFinApp(["fin.payment", "fin.payment.credit"], async (app) => {
    const { anna, boss } = await users(app);
    const goodwill = { usrId: anna, amount: 5000, currency: "CHF", text: "Goodwill" };
    await asUser(app, boss, () => invoke(api, "POST", "/", goodwill));
    const read = await asUser(app, boss, () => invoke(api, "GET", "/", { usrId: anna })) as {
      balances: { amount: number }[];
      moves: unknown[];
    };
    assertEquals([read.balances.map((b) => b.amount), read.moves.length], [[5000], 1]);
    await assertRejects(() => asUser(app, anna, () => invoke(api, "GET", "/", { usrId: anna })), Error, "Access denied");
    await assertRejects(() => asUser(app, anna, () => invoke(api, "POST", "/", goodwill)), Error, "Access denied");
  });
});

import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { assertStringIncludes, fakeT, testContext } from "@qino/qino/tests";
import { add } from "@qino/qino/fin.payment.credit";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import api from "../nodeApi.ts";
import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("cms.cont.fin.my.credit: a frame the browser fills, for signed-in users only", async () => {
  const node = { app: { t: fakeT } } as never;
  assertStringIncludes(String(await cms.node.render(node, { ctx: await testContext({ set: { user: {} } }) } as never)), "data-credit");
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: null } } as never)), "Please sign in.");
});

test("cms.cont.fin.my.credit: a user sees their own, nobody else's", async () => {
  await withFinApp(["fin.payment", "fin.payment.credit"], async (app) => {
    const { anna, ben } = await users(app);
    await add(app, anna, { amount: 5000, currency: "CHF", text: "Goodwill" });
    const as = (usrId: number) => asUser(app, usrId, () => api({ app } as Node));
    const { balances, moves } = await as(anna);
    assertEquals([balances.map((b) => b.amount), moves.map((m) => m.text)], [[5000], ["Goodwill"]]);
    assertEquals(await as(ben), { balances: [], moves: [] });
    await assertRejects(() => as(0), Error, "Access denied");
  });
});

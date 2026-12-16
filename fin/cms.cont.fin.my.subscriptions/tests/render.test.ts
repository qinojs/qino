import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { assertStringIncludes, fakeT } from "@qino/qino/tests";
import { subscribe } from "@qino/qino/fin.subscription";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import api from "../nodeApi.ts";
import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("cms.cont.fin.my.subscriptions: a frame the browser fills, for signed-in users only", async () => {
  const node = { app: { t: fakeT } } as never;
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: {} } } as never)), "data-subscriptions");
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: null } } as never)), "Please sign in.");
});

test("cms.cont.fin.my.subscriptions: a user sees and ends their own, nobody else's", async () => {
  await withFinApp(["fin.payment", "fin.invoice", "fin.subscription"], async (app) => {
    const { anna, ben } = await users(app);
    const values = { name: "Hosting", price: 24000, currency: "CHF", start: "2027-03-01" };
    const own = await subscribe(app, { ...values, usrId: anna }), other = await subscribe(app, { ...values, usrId: ben });
    const as = (usrId: number, vars: { cancel?: number }) => asUser(app, usrId, () => api({ app } as Node, vars));
    assertEquals((await as(anna, {}) as { id: number; label: string }[]).map((s) => [s.id, s.label]), [[own, "Hosting"]]);
    await assertRejects(() => as(anna, { cancel: other }), Error, "no subscription");
    await assertRejects(() => as(0, {}), Error, "Access denied");
    await as(anna, { cancel: own });
    const ends = await app.db.col`SELECT end_date FROM subscription ORDER BY id`;
    assertEquals(ends.map((end) => end && String(end).slice(0, 10)), ["2027-03-01", null]);
  });
});

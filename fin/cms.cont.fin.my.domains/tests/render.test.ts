import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";
import { assertStringIncludes, fakeT } from "@qino/qino/tests";
import { link, save } from "@qino/qino/fin.hosting";
import { subscribe } from "@qino/qino/fin.subscription";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import api from "../nodeApi.ts";
import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("cms.cont.fin.my.domains: a frame the browser fills, for signed-in users only", async () => {
  const node = { app: { t: fakeT } } as never;
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: {} } } as never)), "data-domains");
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: null } } as never)), "Please sign in.");
});

test("cms.cont.fin.my.domains: a user sees their own with what they are billed by, nobody else's", async () => {
  await withFinApp(["fin.payment", "fin.invoice", "fin.subscription", "fin.hosting"], async (app) => {
    const { anna, ben } = await users(app);
    await save(app, "anna.ch", { usrId: anna });
    await save(app, "ben.ch", { usrId: ben });
    const sub = await subscribe(app, { usrId: anna, name: "Hosting", price: 24000, currency: "CHF", start: "2027-01-01" });
    await link(app, "anna.ch", sub);
    const as = (usrId: number) => asUser(app, usrId, () => api({ app } as Node));
    assertEquals((await as(anna)).map((d) => [d.name, d.subscriptions.map((s) => s.label)]), [["anna.ch", ["Hosting"]]]);
    await assertRejects(() => as(0), Error, "Access denied");
  });
});

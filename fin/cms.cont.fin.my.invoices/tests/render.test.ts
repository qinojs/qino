import { test } from "node:test";
import { assertEquals, assertRejects, assertStringIncludes, fakeT } from "@qino/qino/tests";
import { attach, create, issue } from "@qino/qino/fin.invoice";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import api from "../nodeApi.ts";
import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("cms.cont.fin.my.invoices: a frame the browser fills, for signed-in users only", async () => {
  const node = { app: { t: fakeT } } as never;
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: {} } } as never)), "data-invoices");
  assertStringIncludes(String(await cms.node.render(node, { ctx: { user: null } } as never)), "Please sign in.");
});

test("cms.cont.fin.my.invoices: a user sees and pays their own issued invoices, nobody else's", async () => {
  await withFinApp(["fin.payment", "fin.bank", "fin.payment.qrbill", "fin.invoice"], async (app) => {
    await app.settings["fin.payment.qrbill"].iban("CH44 3199 9123 0008 8901 2");
    const { anna, ben } = await users(app);
    const draft = (usrId: number) =>
      create(app, { currency: "CHF", usrId, internalNote: "pays late", lines: [{ name: "Design", price: 10000 }] });
    const own = Number((await issue(app, await draft(anna)))?.id);
    const hidden = await draft(anna), other = Number((await issue(app, await draft(ben)))?.id);
    const received = await create(app, { direction: "in", number: "R-1", currency: "CHF", usrId: anna, lines: [{ name: "Rent", price: 100 }] });
    await issue(app, received); // what we owe them as a supplier
    const as = <T>(usrId: number, vars: Parameters<typeof api>[1]) =>
      asUser(app, usrId, () => api({ app } as Node, vars)) as Promise<T>;

    const list = await as<{ id: number }[]>(anna, {});
    assertEquals(list.map((i) => i.id), [own]);
    for (const key of ["data", "internal_note"]) assertEquals(key in list[0], false); // not theirs to see
    for (const id of [hidden, other, received]) {
      for (const vars of [{ pdf: id }, { methods: id }, { pay: id, method: "qrbill" }]) {
        await assertRejects(() => as(anna, vars), Error, "no invoice");
      }
    }
    await assertRejects(() => as(0, {}), Error, "Access denied"); // signed out: nothing

    assertEquals((await as<{ method: string }[]>(anna, { methods: own })).map((w) => w.method), ["qrbill"]);
    await assertRejects(() => as(anna, { pay: own, method: "cash" }), Error, "not payable");
    // back to this site only
    for (const [back, to] of [["https://evil.test/", "https://shop.test/"], ["https://shop.test/my?a=1", "https://shop.test/my?a=1"]]) {
      const paid = await as<{ redirect: string }>(anna, { pay: own, method: "qrbill", back });
      assertStringIncludes(paid.redirect, "/payment/pay/");
      assertEquals(await app.db.one`SELECT return_url FROM payment ORDER BY id DESC LIMIT 1`, to);
      await app.db.exec`DELETE FROM payment`;
    }
    await app.settings.core.url("https://not-yet-in-dns.test/"); // the link is where one asked, not core.url
    await attach(app, hidden, await app.dbFiles.add(new File(["%PDF"], "a.pdf", { type: "application/pdf" })));
    await issue(app, hidden);
    const pdf = new URL((await as<{ url: string }>(anna, { pdf: hidden })).url);
    assertEquals([pdf.origin, pdf.searchParams.has("sig")], ["https://shop.test", true]); // signed: it needs no other right
  });
});

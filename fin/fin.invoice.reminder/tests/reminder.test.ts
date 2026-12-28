import { test } from "node:test";
import { addDays, today } from "@qino/qino/fin";
import { cancel, create, issue, lines, owed, refOf, remove } from "@qino/qino/fin.invoice";
import { record } from "@qino/qino/fin.payment";
import { setTransport } from "@qino/qino/messaging.email";
import { assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { inRequest, withFinApp } from "../../tests/app.ts";
import { remind, remindDue } from "../mod.ts";

import type { App } from "@qino/qino";

// on the server's calendar, as the reminders count
const day = (n: number) => addDays(today(), n);

const MODULES = ["fin.payment", "fin.invoice", "messaging", "messaging.email", "fin.invoice.reminder"];

/** A customer who can be mailed, and the mails that go out. */
async function customer(app: App, fail = false) {
  app.languages.setLangs(["en", "de"]);
  await app.settings["messaging.email"].address("office@atelier.test");
  const sent: Record<string, unknown>[] = [];
  setTransport(app, {
    send: (m) => fail
      ? Promise.resolve({ successful: false, errorMessages: [] })
      : (sent.push(m as Record<string, unknown>), Promise.resolve({ successful: true })),
  });
  const usr = Number(await app.db.table("usr").insert({
    active: 1, pw: "", superuser: 0, given_name: "Anna", family_name: "Muster",
  }));
  await app.db.table("usr_contact").insert({ type: "email", address: "anna@example.com", usr_id: usr, main: 1 });
  return { usr, sent };
}

const lines8 = [{ name: "Design", price: 10000, taxRate: 8.1 }];
const issued = async (app: App, values: Record<string, unknown>) =>
  Number((await issue(app, await create(app, { currency: "CHF", lines: lines8, ...values })))?.id);
const reminders = (app: App) => app.db.query`SELECT * FROM invoice WHERE type = 'reminder' ORDER BY id`;
const listed = (app: App, id: number) =>
  app.db.query`SELECT listed_id, open, level FROM invoice_listed WHERE invoice_id = ${id} ORDER BY listed_id`;

test("overdue invoices are reminded in levels, apart, one reminder per customer", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr, sent } = await customer(app);
    await app.settings["fin.invoice.reminder"].issue(true); // drafts unless set
    const old = await issued(app, { usrId: usr, lang: "de", date: day(-70), due: day(-40) });
    const older = await issued(app, { usrId: usr, lang: "de", date: day(-80), due: day(-50) });
    await issued(app, { usrId: usr, due: day(-5) }); // 5 days over: not yet
    const nobody = await issued(app, { due: day(-40) });

    assertEquals(await remindDue(app, { signal: AbortSignal.abort() }), 0); // aborted: the next run goes on
    assertEquals(await remindDue(app), 2); // the customer's two together, and the one without a user alone
    const [first, alone] = await reminders(app);
    assertEquals((await listed(app, Number(first.id))).map((r) => [r.listed_id, r.level]), [[old, 1], [older, 1]]);
    assertEquals([first.usr_id, first.status, first.number, first.sent], [usr, "paid", `M${today().slice(0, 4)}-1`, today()]);
    assertEquals(await owed(app, first), 21620); // no fee: what the two ask for
    assertEquals(String(sent[0].subject), `Zahlungserinnerung ${first.number}`);
    assertEquals((await listed(app, Number(alone.id))).map((r) => r.listed_id), [nobody]);
    assertEquals(alone.sent, null); // nobody to mail it to: printed and posted by hand

    assertEquals(await remindDue(app), 0); // the next level only 10 days after this one
    await app.db.exec`UPDATE invoice SET date = ${day(-10)} WHERE type = 'reminder'`;
    assertEquals(await remindDue(app), 2);
    const second = (await reminders(app)).at(-2)!;
    assertStringIncludes(String(sent[1].subject), "1. Mahnung");
    assertEquals((await listed(app, Number(second.id))).map((r) => r.level), [2, 2]);
  });
});

test("a fee is taxed as what it reminds of, shared by what is open; interest is not taxed", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr } = await customer(app);
    await app.settings["fin.invoice.reminder"].issue(true);
    await app.settings["fin.invoice.reminder"].fees("0, 20");
    await app.settings["fin.invoice.reminder"].interest(5);
    const a = await issued(app, { usrId: usr, due: day(-50) });
    const b = await issued(app, { usrId: usr, due: day(-50), lines: [{ name: "Book", price: 10000, taxRate: 2.6 }] });
    // the payment reminder: no fee, and no interest — in default only once reminded (OR 102)
    const first = await remind(app, [a, b]);
    assertEquals((await lines(app, first)).length, 0);
    await app.db.exec`UPDATE invoice SET date = ${day(-30)} WHERE id = ${first}`;
    // the next level: CHF 20, half at each rate; interest for the 30 days since on 108.10 and 102.60
    const second = await remind(app, [a, b]);
    const charged = await lines(app, second);
    assertEquals(charged.map((l) => [l.amount, Number(l.tax_rate), l.tax_category]), [
      [1000, 8.1, "S"],
      [1000, 2.6, "S"],
      [44, 0, "O"],
      [42, 0, "O"],
    ]);
    assertStringIncludes(String(charged[2].name), "Default interest 5 % on ");
    assertStringIncludes(String(charged[2].name), " for 30 days");
    const reminder = await app.db.row`SELECT * FROM invoice WHERE id = ${second}`;
    assertEquals([reminder?.total, reminder?.tax_included], [2000 + 44 + 42, 1]); // the tax is in the fee
  });
});

test("held, or on a reminder waiting as a draft, an invoice is not reminded again", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr } = await customer(app);
    const held = await issued(app, { usrId: usr, due: day(-40) });
    await app.db.exec`UPDATE invoice SET remind = ${false} WHERE id = ${held}`;
    assertEquals(await remindDue(app), 0);
    await app.db.exec`UPDATE invoice SET remind = ${true} WHERE id = ${held}`;
    assertEquals(await remindDue(app), 1); // drafts by default
    const [draft] = await reminders(app);
    assertEquals(draft.status, "draft"); // to be looked at
    assertEquals(draft.date, null); // dated when issued: its term runs from then
    assertEquals(await remindDue(app), 0); // not twice
  });
});

test("a draft is not issued once what it lists was paid, in part too, or canceled", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr } = await customer(app);
    const remindOf = async () => {
      const id = await issued(app, { usrId: usr, due: day(-40) });
      return { id, draft: await remind(app, [id]) };
    };
    const pay = (id: number, amount: number) =>
      record(app, { direction: "in", provider: "bank", amount, currency: "CHF", ref: refOf(id) });
    const part = await remindOf(), paid = await remindOf(), canceled = await remindOf(), same = await remindOf();
    await pay(part.id, 1000);
    await pay(paid.id, 10810);
    await cancel(app, canceled.id);
    for (const { draft } of [part, paid, canceled]) {
      await assertRejects(() => issue(app, draft), Error, "remind again");
      assertEquals(await app.db.row`SELECT status, number FROM invoice WHERE id = ${draft}`, { status: "draft", number: null });
    }
    await assertRejects(() => inRequest(app, "https://shop.test/", (ctx) => {
      ctx.lang = "de";
      return issue(app, paid.draft);
    }), Error, "Bitte den Entwurf löschen");
    // refused ones took no number
    assertEquals((await issue(app, same.draft))?.number, `M${today().slice(0, 4)}-1`);
    // removed, what is still open is reminded with what is open now
    await remove(app, part.draft);
    const again = await remind(app, [part.id]);
    assertEquals((await listed(app, again)).map((r) => r.open), [9810]);
    assertEquals((await issue(app, again))?.number, `M${today().slice(0, 4)}-2`);
  });
});

test("a reminder that could not be mailed counts all the same: no second one the next day", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr } = await customer(app, true);
    await issued(app, { usrId: usr, due: day(-40) });
    assertEquals(await remindDue(app), 1);
    assertEquals((await reminders(app))[0].sent, null);
    assertEquals(await remindDue(app), 0);
  });
});

test("one reminder is for one debtor and currency, of open invoices of ours", async () => {
  await withFinApp(MODULES, async (app) => {
    const { usr } = await customer(app);
    const a = await issued(app, { usrId: usr, due: day(-40) });
    const b = await issued(app, { due: day(-40) });
    const euro = await issued(app, { usrId: usr, due: day(-40), currency: "EUR" });
    await assertRejects(() => remind(app, [a, b]), Error, "one debtor");
    await assertRejects(() => remind(app, [a, euro]), Error, "one debtor");
    await assertRejects(() => remind(app, [999]), Error, "only open");
  });
});

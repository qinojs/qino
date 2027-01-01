import { test } from "node:test";
import { create, issue } from "@qino/qino/fin.invoice";
import { setTransport } from "@qino/qino/messaging.email";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import api from "../nodeApi.ts";
import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { backendDashboardWidget, backendRowWidget } from "../plugin.ts";
import { render } from "../render.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const FIN = ["fin.payment", "fin.bank", "fin.payment.qrbill", "fin.invoice"];

type Answer = { ok: boolean; message?: string; url?: string };

type As = (url: string, run: (ctx: Ctx) => Promise<unknown>) => Promise<unknown>;

const withApp = (fn: (app: App, as: As, node: Node) => Promise<void>) =>
  withFinApp([...FIN, "cms"], async (app) => {
    await app.settings["fin.payment.qrbill"].iban("CH44 3199 9123 0008 8901 2");
    await fn(app, (url, run) => inRequest(app, url, run), backendNode(app, "/backend/invoices"));
  });

/** What the editor sends: every field of the form, the second line left empty. */
const edited = {
  currency: "chf", name: "Kunde & Co", streetAddress: "Seeweg 2", postalCode: "3000",
  addressLocality: "Bern", addressCountry: "ch", vatID: "", usrId: "", taxIncluded: "", text: "Danke",
  date: "", term: "", lang: "",
  name0: "Design", description0: "Logo & colours", quantity0: "2,5", unit0: "h", price0: "120.00", taxRate0: "8.1",
  name1: "", quantity1: "", unit1: "", price1: "", taxRate1: "",
  name5: "Hosting", quantity5: "", unit5: "", price5: "99", taxRate5: "8.1",
};

test("a new invoice opens in the editor, saves as one types, is issued, asked for and paid", async () => {
  await withApp(async (app, as, node) => {
    const base = "http://qino.test/backend/invoices";
    const created = await as(base, () => api(node, { create: { direction: "out", currency: "chf" } })) as Answer;
    const id = Number(new URL(created.url!, "http://-").searchParams.get("id"));
    let page = String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })));
    for (const part of [`data-edit="${id}"`, "data-preview", "data-add-line", "data-action=remove"]) assertStringIncludes(page, part);

    const saved = await as(base, () => api(node, { save: { ...edited, id: String(id) } })) as Answer & { html: string };
    assertEquals(saved.ok, true, saved.message);
    for (const part of ["Kunde &amp; Co", "Design", "Logo &amp; colours", "Hosting", "Danke"]) assertStringIncludes(saved.html, part); // the preview
    const row = await app.db.row`SELECT * FROM invoice WHERE id = ${id}`;
    assertEquals([row?.status, row?.currency, row?.net, row?.tax, row?.total], ["draft", "CHF", 39900, 3232, 43132]);
    assertEquals(JSON.parse(String(row?.party)).address.addressCountry, "CH");
    // the term is typed in days; the due date follows from it on issue
    await as(base, () => api(node, { save: { ...edited, term: "10", id: String(id) } }));
    assertStringIncludes(String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx }))), 'name=term min=0 value="10"');
    // a category that follows from the rate stays automatic: it changes with the rate
    assertEquals(/<option value="[SO]" selected/.test(String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })))), false);
    // a line dragged up: its fields come first, so it does
    const { name5, quantity5, unit5, price5, taxRate5, ...rest } = edited;
    await as(base, () => api(node, { save: { name5, quantity5, unit5, price5, taxRate5, ...rest, id: String(id) } }));
    assertEquals(await app.db.col`SELECT name FROM invoice_line WHERE invoice_id = ${id} ORDER BY sort`, ["Hosting", "Design"]);
    const viewed = await as(base, () => api(node, { pdf: String(id) })) as Answer & { pdf: string };
    assertEquals(viewed.ok, true, viewed.message);
    assertEquals(atob(viewed.pdf).slice(0, 5), "%PDF-"); // the draft as PDF, not kept
    assertEquals((await app.db.row`SELECT file_id FROM invoice WHERE id = ${id}`)?.file_id, null);
    await as(base, () => api(node, { save: { ...edited, id: String(id) } }));
    page = String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, 'value="120"'); // prices come back as typed
    // a unit price finer than a minor unit stays so, and grouped amounts are read
    await as(base, () => api(node, { save: { ...edited, price0: "0.2345", price5: "1'200,50", id: String(id) } }));
    assertEquals(await app.db.col`SELECT price FROM invoice_line WHERE invoice_id = ${id} ORDER BY sort`, [23.45, 120050]);
    await as(base, () => api(node, { save: { ...edited, id: String(id) } }));
    await as(base, () => api(node, { save: { ...edited, text: "", id: String(id) } }));
    assertEquals((await app.db.row`SELECT text FROM invoice WHERE id = ${id}`)?.text, ""); // emptied is cleared
    await as(base, () => api(node, { save: { ...edited, date: "2027-01-02", id: String(id) } }));
    await as(base, () => api(node, { save: { ...edited, id: String(id) } }));
    assertEquals((await app.db.row`SELECT date FROM invoice WHERE id = ${id}`)?.date, null); // a date too
    await app.db.exec`UPDATE invoice SET ref = ${"shop.order:12"} WHERE id = ${id}`; // as a shop would
    await as(base, () => api(node, { save: { ...edited, id: String(id) } }));
    assertEquals((await app.db.row`SELECT ref FROM invoice WHERE id = ${id}`)?.ref, "shop.order:12"); // saving keeps it

    const issued = await as(base, () => api(node, { action: { action: "issue", id: String(id) } })) as Answer;
    assertStringIncludes(issued.message!, `${new Date().getFullYear()}-1`);
    page = String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, "data-request"); // the QR bill is offered for the open amount
    assert(!page.includes("data-action=issue"));

    const asked = await as(base, () => api(node, { request: { id: String(id), method: "qrbill" } })) as Answer;
    assertStringIncludes(asked.message!, "/payment/pay/");
    await as(base, () => api(node, { record: { id: String(id), amount: "", provider: "cash" } }));
    assertEquals((await app.db.row`SELECT status, paid FROM invoice WHERE id = ${id}`)?.status, "paid");

    const overview = String(await as(base, (ctx) => render(node, { ctx })));
    assertStringIncludes(overview, "Kunde &amp; Co");
    assert(!String(await as(`${base}?overdue=1`, (ctx) => render(node, { ctx }))).includes("Kunde &amp; Co"));
  });
});

test("a draft is thrown away; an unpaid issued invoice is revised into a new draft", async () => {
  await withApp(async (app, as, node) => {
    const base = "http://qino.test/backend/invoices";
    const action = (name: string, id: number) => as(base, () => api(node, { action: { action: name, id: String(id) } })) as Promise<Answer>;
    const make = async () => {
      const created = await as(base, () => api(node, { create: { direction: "out", currency: "CHF" } })) as Answer;
      const id = Number(new URL(created.url!, "http://-").searchParams.get("id"));
      await as(base, () => api(node, { save: { ...edited, id: String(id) } }));
      return id;
    };
    const draft = await make();
    await action("remove", draft);
    assertEquals(await app.db.row`SELECT id FROM invoice WHERE id = ${draft}`, undefined);

    const id = await make();
    await action("issue", id);
    assertStringIncludes(String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx }))), "data-action=revise");
    const revised = await action("revise", id);
    const copy = Number(new URL(revised.url!, "http://-").searchParams.get("id"));
    assertEquals((await app.db.row`SELECT status FROM invoice WHERE id = ${id}`)?.status, "canceled");
    assertEquals((await app.db.row`SELECT status, total FROM invoice WHERE id = ${copy}`)?.total, 43132);
  });
});

test("a received invoice shows its original beside the editor; the receipt is uploaded there", async () => {
  await withApp(async (_app, as, node) => {
    const base = "http://qino.test/backend/invoices";
    const created = await as(base, () => api(node, { create: { direction: "in", currency: "CHF" } })) as Answer;
    const id = Number(new URL(created.url!, "http://-").searchParams.get("id"));
    let page = String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `data-attach="${id}"`);
    assert(!page.includes("data-preview")); // no print preview: the original is what counts
    const file = { name: "bill.png", type: "image/png", data: new Uint8Array([137, 80, 78, 71]).toBase64() };
    const attached = await as(base, () => api(node, { attach: { id: String(id), file } })) as Answer;
    assertEquals(attached.ok, true, attached.message);
    page = String(await as(`${base}?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, "bill.png");
    assertStringIncludes(page, "<img");
  });
});

test("a user is picked and gives the invoice their name, address and language", async () => {
  await withApp(async (app, as, node) => {
    const id = Number(await app.db.table("usr").insert({
      active: 1, pw: "", superuser: 0, given_name: "Anna", family_name: "Muster", organization: "Muster AG",
      street_address: "Seeweg 2", postal_code: "3000", address_locality: "Bern", address_country: "CH", lang: "de",
    }));
    const draft = Number(await create(app, { currency: "CHF", lines: [], usrId: id }));
    const page = String(await as(`http://qino.test/?id=${draft}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `name=usrId data-user value="${id}"`);
    const found = await as("http://qino.test/", () => api(node, { users: "muster" })) as { value: number }[];
    assertEquals(found.map((u) => u.value), [id]); // the customer is searched for
    assertEquals(await as("http://qino.test/", () => api(node, { usr: String(id) })), {
      name: "Muster AG", streetAddress: "Seeweg 2", postalCode: "3000", addressLocality: "Bern",
      addressRegion: "", addressCountry: "CH", lang: "de",
    });
  });
});

test("an issued invoice is mailed with its PDF, in its language, to the address typed", async () => {
  await withFinApp([...FIN, "messaging", "messaging.email"], async (app) => {
    app.languages.setLangs(["en", "de"]);
    await app.settings["messaging.email"].address("office@atelier.test");
    const sent: Record<string, unknown>[] = [];
    setTransport(app, {
      send: (m) => (sent.push(m as Record<string, unknown>), Promise.resolve({ successful: true })),
    });
    const node = backendNode(app, "/backend/invoices");
    const lines = [{ name: "Design", price: 10000 }];
    const id = Number((await issue(app, await create(app, { currency: "CHF", lang: "de", lines })))?.id);
    const base = "http://qino.test/backend/invoices";
    const page = String(await inRequest(app, `${base}?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `data-send="${id}"`);
    const to = { id: String(id), email: "kunde@example.com" };
    const answer = await inRequest(app, base, () => api(node, { send: to }));
    assertEquals((answer as Answer).ok, true, (answer as Answer).message);
    assertEquals(String(sent[0].subject), `Rechnung ${new Date().getFullYear()}-1`);
    assertEquals((sent[0].attachments as unknown[]).length, 1); // the PDF, printed for it
    assert((await app.db.row`SELECT file_id FROM invoice WHERE id = ${id}`)?.file_id);
  });
});

test("a credit note is made from an invoice, and what it owes goes onto the customer's credit", async () => {
  await withFinApp([...FIN, "fin.payment.credit"], async (app) => {
    const node = backendNode(app, "/backend/invoices");
    const base = "http://qino.test/backend/invoices";
    const as = (run: (ctx: Ctx) => Promise<unknown>) => inRequest(app, base, run);
    const usr = Number(await app.db.table("usr").insert({
      active: 1, pw: "", superuser: 0, given_name: "Anna", family_name: "Muster",
    }));
    const lines = [{ name: "Design", price: 10000 }];
    const id = Number((await issue(app, await create(app, { currency: "CHF", usrId: usr, lines })))?.id);
    await as(() => api(node, { record: { id: String(id), amount: "", provider: "bank" } })); // paid in full
    const made = await as(() => api(node, { action: { action: "credit", id: String(id) } })) as Answer;
    const note = Number(new URL(made.url!, "http://-").searchParams.get("id"));
    await issue(app, note);
    const page = String(await inRequest(app, `${base}?id=${note}`, (ctx) => render(node, { ctx })));
    for (const part of ["data-action=tocredit", "Paid back"]) assertStringIncludes(page, part);
    await as(() => api(node, { action: { action: "tocredit", id: String(note) } }));
    assertEquals((await app.db.row`SELECT status FROM invoice WHERE id = ${note}`)?.status, "paid");
    assertEquals(Number(await app.db.one`SELECT SUM(amount) FROM payment_credit WHERE usr_id = ${usr}`), 10000);
  });
});

test("issued, it goes to the customer at once where asked to, and says when", async () => {
  await withFinApp([...FIN, "messaging", "messaging.email"], async (app) => {
    await app.settings["messaging.email"].address("office@atelier.test");
    const mails: unknown[] = [];
    setTransport(app, { send: (m) => (mails.push(m), Promise.resolve({ successful: true })) });
    const node = backendNode(app, "/backend/invoices");
    const id = await create(app, { currency: "CHF", lines: [{ name: "Design", price: 10000 }] });
    const usr = Number(await app.db.table("usr").insert({ active: 1, pw: "", superuser: 0, family_name: "Muster" }));
    await app.db.table("usr_contact").insert({ type: "email", address: "anna@example.com", usr_id: usr, main: 1 });
    await app.db.exec`UPDATE invoice SET usr_id = ${usr} WHERE id = ${id}`; // picked in the editor
    const as = (vars: Record<string, unknown>) => inRequest(app, "http://qino.test/", () => api(node, vars));
    // issued, it asks whether to send it, to the address the invoice has now
    const issued = await as({ action: { action: "issue", id: String(id) } }) as Answer & { ask: string; then: Record<string, unknown> };
    assertStringIncludes(issued.ask, "anna@example.com");
    assertStringIncludes(String(await as(issued.then).then((a) => (a as Answer).message)), "Sent.");
    assertEquals(mails.length, 1);
    const page = String(await inRequest(app, `http://qino.test/backend/invoices?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `data-sent="${id}"`);
  });
});

test("a customer's page shows their invoices as a card, and nothing without any", async () => {
  await withApp(async (app, as, node) => {
    const id = Number(await app.db.table("usr").insert({ active: 1, pw: "", superuser: 0, given_name: "Anna" }));
    const page = await node.page();
    const card = () => as("http://qino.test/", () => backendRowWidget.usr(app, id, page)).then(String);
    assertEquals(await card(), "");
    const draft = Number(await create(app, { currency: "CHF", lines: [], usrId: id }));
    const out = await card();
    assertStringIncludes(out, `?id=${draft}">#${draft}</a>`);
    assertStringIncludes(out, "draft");
  });
});

test("the list shows overdue as status, the due date on hover, no column of its own", async () => {
  await withApp(async (app, as, node) => {
    const late = Number(await create(app, { currency: "CHF", date: "2020-01-01", term: 30, lines: [{ name: "Hosting", price: 24000 }] }));
    await issue(app, late);
    const fresh = Number(await create(app, { currency: "CHF", lines: [{ name: "Domain", price: 1000 }] }));
    await issue(app, fresh);
    const page = String(await as("http://qino.test/backend/invoices", (ctx) => render(node, { ctx })));
    assert(!page.includes("<th>Due") && !page.includes("<th>Paid") && page.includes("<th>#"));
    assertStringIncludes(page, `<span title="Due 2020-01-31"><small class=u2-badge style="--color:var(--red)">overdue</small></span>`);
    assertEquals(page.match(/>overdue</g)?.length, 1); // the fresh one is open, not overdue
    // the party is text, cut by CSS where long, whole in its title — not a link of its own
    const party = await app.db.table("usr").insert({ active: 0, pw: "", superuser: 0, given_name: "", family_name: "", organization: "Lange Firma AG" });
    await issue(app, Number(await create(app, { currency: "CHF", usrId: Number(party), party: { name: "Lange Firma AG" }, lines: [{ name: "Hosting", price: 100 }] })));
    assertStringIncludes(String(await as("http://qino.test/backend/invoices", (ctx) => render(node, { ctx }))), `<span class=-party title="Lange Firma AG">Lange Firma AG</span>`);
  });
});

test("the list says what is left of an open invoice, only where part of it is paid", async () => {
  await withApp(async (app, as, node) => {
    const id = Number(await create(app, { currency: "CHF", lines: [{ name: "Hosting", price: 24000 }] }));
    await issue(app, id);
    await app.db.exec`UPDATE invoice SET paid = 10000 WHERE id = ${id}`;
    const page = String(await as("http://qino.test/backend/invoices", (ctx) => render(node, { ctx })));
    assert(/<small title="Open amount">CHF\s140\.00<\/small>/.test(page));
  });
});

test("an invoice of the shop says that canceling it leaves the order", async () => {
  await withApp(async (app, as, node) => {
    const page = async (ref: string) => {
      const id = Number(await create(app, { currency: "CHF", ref, lines: [{ name: "Cup", price: 100 }] }));
      await issue(app, id);
      return String(await as(`http://qino.test/backend/invoices?id=${id}`, (ctx) => render(node, { ctx })));
    };
    const shop = await page("cms.shop:12");
    assertStringIncludes(shop, "stays used. The order in the shop stays: cancel it there.\"");
    assertStringIncludes(shop, "order #12");
    assert(!(await page("else:12")).includes("The order in the shop"));
  });
});

test("a party's invoices: the list filters by it, its card links there once there are more than it shows", async () => {
  await withApp(async (app, as, node) => {
    const usr = Number(await app.db.table("usr").insert({ active: 0, pw: "", superuser: 0, given_name: "", family_name: "", organization: "Viel AG" }));
    for (let i = 0; i < 11; i++) await create(app, { currency: "CHF", usrId: usr, party: { name: "Viel AG" }, lines: [{ name: "x", price: 100 }] });
    await create(app, { currency: "CHF", party: { name: "Andere AG" }, lines: [{ name: "y", price: 100 }] });
    const list = String(await as(`http://qino.test/backend/invoices?usr=${usr}`, (ctx) => render(node, { ctx })));
    assert(list.includes("Viel AG") && !list.includes("Andere AG"));
    const card = String(await as("http://qino.test/", async () => backendRowWidget.usr(app, usr, await node.page())));
    assertStringIncludes(card, `?usr=${usr}">All 11 invoices</a>`);
  });
});

test("a pro forma becomes its invoice; an invoice is held, reminded, written off", async () => {
  await withFinApp([...FIN, "fin.invoice.reminder"], async (app) => {
    await app.settings["fin.invoice.reminder"].issue(true); // drafts unless set
    const node = backendNode(app, "/backend/invoices");
    const as = (url: string, run: (ctx: Ctx) => Promise<unknown>) => inRequest(app, url, run);
    const base = "http://qino.test/backend/invoices";
    const act = (action: string, id: number) => as(base, () => api(node, { action: { action, id: String(id) } })) as Promise<Answer>;
    const idOf = (answer: Answer) => Number(new URL(answer.url!, "http://-").searchParams.get("id"));

    const created = await as(base, () => api(node, { create: { direction: "proforma", currency: "chf" } })) as Answer;
    const proforma = idOf(created);
    await as(base, () => api(node, { save: { ...edited, id: String(proforma) } }));
    await act("issue", proforma);
    assertStringIncludes(String(await as(`${base}?id=${proforma}`, (ctx) => render(node, { ctx }))), "data-action=finalize");
    const invoice = idOf(await act("finalize", proforma));
    const page = String(await as(`${base}?id=${invoice}`, (ctx) => render(node, { ctx })));
    for (const part of [`data-action="hold"`, "data-action=remind", "data-action=writeOff"]) assertStringIncludes(page, part);

    await act("hold", invoice);
    assertEquals(Number(await app.db.one`SELECT remind FROM invoice WHERE id = ${invoice}`), 0);
    await act("release", invoice);
    const reminder = idOf(await act("remind", invoice));
    assertEquals(await app.db.one`SELECT type FROM invoice WHERE id = ${reminder}`, "reminder");
    const shown = String(await as(`${base}?id=${reminder}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(shown, "Reminded invoices");
    // no fees: paid as issued, yet shown as issued — "paid" would read as if the invoice were
    assertEquals(await app.db.one`SELECT status FROM invoice WHERE id = ${reminder}`, "paid");
    assert(shown.includes(">issued</small>") && !shown.includes(">paid</small>"));
    // the invoice names the reminders it is on
    assertStringIncludes(String(await as(`${base}?id=${invoice}`, (ctx) => render(node, { ctx }))), `?id=${reminder}"`);
    await act("writeOff", invoice);
    assertEquals(await app.db.one`SELECT status FROM invoice WHERE id = ${invoice}`, "uncollectible");
  });
});

test("paid by hand, the source is suggested: those the books know an account for", async () => {
  await withFinApp([...FIN, "fin.accounting", "fin.accounting.ch"], async (app) => {
    const node = backendNode(app, "/backend/invoices");
    const draft = await create(app, { direction: "in", number: "S-1", currency: "CHF", lines: [{ name: "Software", price: 5000 }] });
    const id = Number((await issue(app, draft))?.id);
    const page = String(await inRequest(app, `http://qino.test/backend/invoices?id=${id}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(page, `list="sources-${id}"`);
    assertStringIncludes(page, `<option value="bank">1020 Bank`);
    assertStringIncludes(page, `<option value="owner">2210 Kontokorrent Gesellschafter`);
    // a payment provider is no source: its payments go through it
    const refused = await inRequest(app, "http://qino.test/", () =>
      api(node, { record: { id: String(id), amount: "", provider: "qrbill" } })) as { ok: boolean; message: string };
    assertEquals(refused.ok, false);
    assertStringIncludes(refused.message, "payment provider");
  });
});

test("the dashboard card lists the invoices to act on: open ones by due date, the late in red, then drafts", async () => {
  await withApp(async (app, as, node) => {
    const page = await node.page();
    const late = Number((await issue(app, await create(app, { currency: "CHF", party: { name: "Spät AG" }, lines: [{ name: "x", price: 100 }], due: "2020-01-01" })))?.id);
    const draft = Number(await create(app, { currency: "CHF", party: { name: "Entwurf AG" }, lines: [{ name: "y", price: 200 }] }));
    const out = String(await as("http://qino.test/", () => backendDashboardWidget(app, page)));
    assertStringIncludes(out, '<small class=u2-badge style="--color:var(--red)">2020-01-01</small>');
    assert(out.indexOf(`?id=${late}"`) < out.indexOf(`?id=${draft}"`), "open before drafts");
    assertStringIncludes(out, "Entwurf AG");
  });
});

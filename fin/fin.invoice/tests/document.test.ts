import { test } from "node:test";
import { fs } from "@qino/qino";
import { record } from "@qino/qino/fin.payment";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { users, withFinApp } from "../../tests/app.ts";

import { attach, create, creditNote, document, finalize, issue, payerOf, print, revise, setSent, update } from "../mod.ts";

import type { App } from "@qino/qino";

const withApp = (fn: (app: App) => Promise<void>) =>
  withFinApp(["fin.payment", "fin.bank", "fin.payment.qrbill", "fin.invoice"], fn);

const invoice = {
  currency: "CHF",
  party: { name: "Kunde & Co", address: { streetAddress: "Seeweg 2", postalCode: "3000", addressLocality: "Bern" } },
  lines: [
    { name: "Design <draft>", quantity: 2.5, unit: "h", price: 12000, taxRate: 8.1 },
    { name: "Book", description: "Second <b>edition</b><script>x</script>\nhardcover", price: 3990, taxRate: 2.6 },
    { name: "Power", quantity: 100, unit: "kWh", price: 23.45, taxRate: 8.1 },
  ],
  text: "Thank <mark>you</mark>.<img src=x>\nPayable within 30 days.",
  date: "2026-10-07",
};

test("the document shows sender, recipient, lines and tax per rate, escaped", async () => {
  await withApp(async (app) => {
    const id = Number((await issue(app, await create(app, invoice)))?.id);
    const doc = (await document(app, id)).replaceAll("\u00a0", " "); // Intl keeps "CHF" and the amount together
    for (const part of [
      "Atelier Muster · Hauptgasse 1 · 3280 Murten</p>", // the sender above the window; no country: not abroad
      '"Atelier Muster · Hauptgasse 1 · 3280 Murten" "\\A" "VAT ID CHE-123.456.789 MWST"', // and in the foot of every page …
      "Atelier Muster · Hauptgasse 1 · 3280 Murten\nVAT ID CHE-123.456.789 MWST</footer>", // … and below the sheet on screen
      "Kunde &amp; Co\nSeeweg 2\n3000 Bern",
      "Design &lt;draft&gt;",
      "<div class=description>Second <b>edition</b>\nhardcover</div>", // inline HTML, sanitized
      "2026-1",
      '<span class=currency>CHF </span>120.00', // a unit price in the currency's decimals …
      '<span class=currency>CHF </span>0.2345', // … and finer where it is
      'Unit price <span class=currency>CHF</span>', // the lines' currency is in their head
      "8.1 %",
      "2.6 %",
      "Thank <mark>you</mark>.\nPayable within 30 days.", // the notes too
    ]) assertStringIncludes(doc, part);
  });
});

test("the contact has a line of its own below the name; a QR bill's one name line takes both", async () => {
  await withApp(async (app) => {
    const party = { ...invoice.party, contact: "Anna Muster" };
    const id = Number((await issue(app, await create(app, { ...invoice, party })))?.id);
    assertStringIncludes(await document(app, id), "Kunde &amp; Co\nAnna Muster\nSeeweg 2\n3000 Bern");
    assertEquals(payerOf({ party: JSON.stringify(party) })?.name, "Kunde & Co, Anna Muster");
  });
});

test("the customer number is the user's; without a user, no line", async () => {
  await withApp(async (app) => {
    const { anna } = await users(app);
    const own = Number((await issue(app, await create(app, { ...invoice, usrId: anna })))?.id);
    assertStringIncludes(await document(app, own), `<div class=customer><dt>Customer number<dd>${anna}</div>`);
    const none = Number((await issue(app, await create(app, invoice)))?.id);
    assertEquals((await document(app, none)).includes("class=customer"), false);
  });
});

test("what came in shows below the total; paid in full, no term is asked", async () => {
  await withApp(async (app) => {
    const issued = await issue(app, await create(app, { ...invoice, term: 30 }));
    const id = Number(issued?.id), total = Number(issued?.total);
    const pay = (amount: number) => record(app, { direction: "in", provider: "cash", amount, currency: "CHF", ref: `fin.invoice:${id}` });
    assertEquals((await document(app, id)).includes("<th colspan=5>Paid"), false); // nothing in yet: no rows
    await pay(1000);
    let doc = await document(app, id);
    for (const part of ["<th colspan=5>Paid", "<th colspan=5>Amount due", "<dt>Due<dd>"]) assertStringIncludes(doc, part);
    await pay(total - 1000);
    doc = await document(app, id);
    assertStringIncludes(doc, "<th colspan=5>Paid");
    assertEquals(doc.includes("<dt>Due<dd>"), false);
  });
});

test("across a border both addresses show their country, written out in capitals on the last line", async () => {
  await withApp(async (app) => {
    const party = { name: "Client SA", address: { streetAddress: "12 rue de la Paix", extendedAddress: "c/o Agence", addressLocality: "Paris", addressCountry: "FR" } };
    const doc = await document(app, Number((await issue(app, await create(app, { ...invoice, party })))?.id));
    assertStringIncludes(doc, "3280 Murten · SWITZERLAND</p>");
    // the street second last, any addition above it (Post)
    assertStringIncludes(doc, "Client SA\nc/o Agence\n12 rue de la Paix\nParis\nFRANCE");
  });
});

test("a sender without a country knows no border: the recipient's country stays out", async () => {
  await withApp(async (app) => {
    await app.settings.identity.organization.address.addressCountry("");
    const party = { name: "Client SA", address: { streetAddress: "12 rue de la Paix", addressLocality: "Paris", addressCountry: "FR" } };
    const doc = await document(app, Number((await issue(app, await create(app, { ...invoice, party })))?.id));
    assertStringIncludes(doc, "Client SA\n12 rue de la Paix\nParis</address>");
  });
});

test("an issued invoice prints to a PDF kept as its file", async () => {
  if (globalThis.Deno && (await Deno.permissions.query({ name: "run" })).state !== "granted") return; // no browser to start
  await withApp(async (app) => {
    const id = Number((await issue(app, await create(app, invoice)))?.id);
    const pdf = await print(app, id).catch((e) => {
      if (!String(e.message).includes("no Chromium")) throw e;
    });
    if (!pdf) return;
    assertEquals((await app.db.row`SELECT file_id FROM invoice WHERE id = ${id}`)?.file_id, pdf.id);
    const again = await print(app, id);
    assertEquals((await app.db.row`SELECT file_id FROM invoice WHERE id = ${id}`)?.file_id, again.id);
    assertEquals(await app.db.one`SELECT id FROM file WHERE id = ${pdf.id}`, undefined); // the old print is gone
    await setSent(app, id, "2026-10-08");
    await assertRejects(() => print(app, id), Error, "stays as sent"); // what went out stays as it was
  });
});

test("with a method set, an issued invoice asks for its payment and carries its slip", async () => {
  await withApp(async (app) => {
    await app.settings["fin.payment.qrbill"].iban("CH44 3199 9123 0008 8901 2");
    await app.settings["fin.invoice"].method("qrbill");
    const id = await create(app, invoice);
    assertStringIncludes(await document(app, id), "<svg"); // the draft shows the QR bill it will get
    await issue(app, id);
    const asked = await app.db.row`SELECT provider, amount, status FROM payment WHERE ref = ${"fin.invoice:" + id}`;
    assertEquals([asked?.provider, asked?.status], ["qrbill", "pending"]);
    const doc = await document(app, id);
    assertStringIncludes(doc, "<svg"); // the QR bill on its page
    assertStringIncludes(doc, "IBAN CH44 3199 9123 0008 8901 2 · VAT ID"); // and the account in the foot, for who pays without it
  });
});

test("a received invoice keeps its original as its file: attached, never replaced by a print", async () => {
  await withApp(async (app) => {
    const original = await app.dbFiles.add(new File([new Uint8Array([37, 80, 68, 70])], "bill.pdf", { type: "application/pdf" }));
    const id = await create(app, { ...invoice, direction: "in", number: "R-77" });
    await attach(app, id, original);
    assertEquals(Number(await app.db.one`SELECT file_id FROM invoice WHERE id = ${id}`), original.id);
    await issue(app, id);
    await assertRejects(() => print(app, id), Error, "original");
    const other = await app.dbFiles.add(new File(["x"], "other.pdf", { type: "application/pdf" }));
    await assertRejects(() => attach(app, id, other), Error, "keeps its file");
  });
});

test("a received invoice revised: its draft keeps what was read and a copy of the original", async () => {
  await withApp(async (app) => {
    const original = await app.dbFiles.add(new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    const id = await create(app, { ...invoice, direction: "in", number: "R-77", data: { read: { total: 4726 } } });
    await attach(app, id, original);
    await issue(app, id);
    const draft = await revise(app, id);
    const row = await app.db.row`SELECT * FROM invoice WHERE id = ${draft}`;
    assertEquals(JSON.parse(String(row?.data)), { read: { total: 4726 } });
    const copy = await app.dbFiles.file(Number(row?.file_id));
    assert(copy.id !== original.id); // a file of its own: replacing it leaves the canceled one's
    assertEquals(new TextDecoder().decode(await fs.bytes(copy.path)), "%PDF");
    await attach(app, draft, await app.dbFiles.add(new File(["x"], "better.pdf", { type: "application/pdf" })));
    assertEquals(Number(await app.db.one`SELECT file_id FROM invoice WHERE id = ${id}`), original.id);
    assert(await original.exists());
  });
});

test("a received invoice whose original is gone is revised without one", async () => {
  await withApp(async (app) => {
    const original = await app.dbFiles.add(new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    const id = await create(app, { ...invoice, direction: "in", number: "R-78" });
    await attach(app, id, original);
    await issue(app, id);
    await fs.remove(original.path); // lost on disk
    const draft = await revise(app, id);
    assertEquals((await app.db.row`SELECT file_id FROM invoice WHERE id = ${draft}`)?.file_id, null);
    assertEquals((await app.db.row`SELECT status FROM invoice WHERE id = ${id}`)?.status, "canceled");
  });
});

test("a replaced file is removed only where nothing else uses it", async () => {
  await withApp(async (app) => {
    const shared = await app.dbFiles.add(new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    const [a, b] = [await create(app, { ...invoice, direction: "in" }), await create(app, { ...invoice, direction: "in" })];
    await attach(app, a, shared);
    await attach(app, b, shared);
    await attach(app, b, await app.dbFiles.add(new File(["x"], "other.pdf", { type: "application/pdf" })));
    assertEquals(await app.db.one`SELECT id FROM file WHERE id = ${shared.id}`, shared.id); // a still holds it
    await attach(app, a, await app.dbFiles.add(new File(["y"], "third.pdf", { type: "application/pdf" })));
    assertEquals(await app.db.one`SELECT id FROM file WHERE id = ${shared.id}`, undefined); // now nobody does
  });
});

test("an invoice speaks its own language, with the texts the module brings", async () => {
  await withApp(async (app) => {
    app.languages.setLangs(["en", "de"]); // a site that speaks German
    const doc = await document(app, Number((await issue(app, await create(app, { ...invoice, lang: "de" })))?.id));
    const draft = await document(app, await create(app, { ...invoice, lang: "de" }));
    assertStringIncludes(draft, "<h1>Rechnung (Entwurf)</h1>"); // no number yet
    for (const part of ["<h1>Rechnung 2026-1</h1>", "<dt>Zahlbar bis<dd>", "Einzelpreis", '<th class="n rate">MwSt.', "Netto"]) assertStringIncludes(doc, part);
    // each part has its handle for the site's CSS
    for (const part of ["<p class=return>", "<dl class=meta>", "<div class=date><dt>Datum<dd>", "<table class=lines>", "<footer class=foot>", "MwSt.-Nr. CHE"]) assertStringIncludes(doc, part);
  });
});

test("a language the site has no texts for falls back to its default one", async () => {
  await withApp(async (app) => {
    const doc = await document(app, Number((await issue(app, await create(app, { ...invoice, lang: "ru" })))?.id));
    assertStringIncludes(doc, `<html lang="${app.languages.def}">`);
  });
});

test("one rate shows below the lines, no tax shows no tax rows", async () => {
  await withApp(async (app) => {
    const of = (lines: { name: string; price: number; taxRate?: number }[]) =>
      create(app, { ...invoice, lines }).then((id) => document(app, id));
    const one = await of([{ name: "Design", price: 10000, taxRate: 8.1 }]);
    assert(!one.includes('class="n rate"')); // no column: the rate is in the tax row
    assertStringIncludes(one, "Tax 8.1 %");
    const none = await of([{ name: "Design", price: 10000 }]);
    for (const part of ["Net", "Tax "]) assert(!none.includes(`<th colspan=4>${part}`), part);
  });
});

test("a credit note prints what it gives back, positive, and names its invoice", async () => {
  await withApp(async (app) => {
    const id = Number((await issue(app, await create(app, invoice)))?.id);
    const note = await creditNote(app, id);
    await update(app, note, { date: "2026-10-08" });
    await issue(app, note);
    const doc = (await document(app, note)).replaceAll(" ", " ");
    for (const part of ["<h1>Credit note 2026-2</h1>", "Corrects invoice 2026-1"]) assertStringIncludes(doc, part);
    assertEquals(/>-[\d'.,]/.test(doc), false); // no amount with a minus
    // it asks for no payment: no due date, no term, neither stored nor printed
    const row = await app.db.row`SELECT due, term FROM invoice WHERE id = ${note}`;
    assertEquals([row?.due, row?.term], [null, null]);
    for (const part of ["Due", "Payable within"]) assertEquals(doc.includes(part), false, part);
  });
});

test("the logo is inside the document: the print needs neither network nor public address", async () => {
  await withApp(async (app) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>`;
    const logo = await app.dbFiles.add(new File([svg], "logo.svg", { type: "image/svg+xml" }));
    await app.db.table("identity_file").ensure({ name: "logo", file_id: logo.id });
    await app.settings.core.url("https://not-yet-in-dns.test/");
    const doc = await document(app, Number((await issue(app, await create(app, invoice)))?.id));
    assertStringIncludes(doc, `<img class=logo src="data:image/svg+xml;base64,`);
    assert(!doc.includes("not-yet-in-dns"));
  });
});

test("a reminder lists the overdue invoices, its fee, and asks for all of it", async () => {
  await withApp(async (app) => {
    const id = Number((await issue(app, await create(app, {
      ...invoice, lines: [{ name: "Design", price: 50000 }], due: "2026-10-20",
    })))?.id);
    const listed = [{ id, open: 50000, level: 2 }];
    const fee = [{ name: "Reminder fee", price: 2000, taxRate: 8.1 }];
    const doc = (await document(app, Number((await issue(app, await create(app, {
      currency: "CHF", party: invoice.party, type: "reminder", lines: fee, listed, date: "2026-11-05",
    })))?.id))).replaceAll("\u00a0", " ");
    for (const part of [
      "<h1>Reminder 1 M2026-1</h1>", // the second time: the first reminder after the payment reminder
      "The following invoices are overdue:",
      "<td>2026-1",
      '<td class="n amount"><span class=currency>CHF </span>500.00',
      "Reminder fee",
      "Amount due: <span class=currency>CHF </span>521.62", // with the tax on the fee
    ]) assertStringIncludes(doc, part);
  });
});

test("a pro forma says what it is, and an invoice made from it names it", async () => {
  await withApp(async (app) => {
    const proforma = Number((await issue(app, await create(app, { ...invoice, type: "proforma" })))?.id);
    assertStringIncludes(await document(app, proforma), "<h1>Pro forma invoice P2026-1</h1>");
    assertStringIncludes(await document(app, await finalize(app, proforma)), "Follows pro forma invoice P2026-1");
  });
});

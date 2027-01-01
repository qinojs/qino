import { test } from "node:test";
import { book, close } from "@qino/qino/fin.accounting";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { strFromU8, unzipSync } from "fflate";

import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { exportBooks } from "../lib/export.ts";
import api from "../nodeApi.ts";
import { render } from "../render.ts";

import type { App } from "@qino/qino";

const withApp = (fn: (app: App) => Promise<void>) =>
  withFinApp(["fin.payment", "fin.invoice", "fin.accounting", "fin.accounting.ch"], fn);

test("the books of a period export as a ZIP: journal, balances, receipts", async () => {
  await withApp(async (app) => {
    const receipt = await app.dbFiles.add(new File(["rent"], "Miete Oktober.pdf", { type: "application/pdf" }));
    const lines = [{ account: "6000", amount: 180000, taxCode: "8.1" }, { account: "1020", amount: -180000 }];
    await book(app, { date: "2026-10-01", text: 'Rent; "October"', lines, files: [receipt] });
    await book(app, { date: "2027-01-01", text: "Next year", lines });
    const files = unzipSync(await exportBooks(app, { from: "2026-01-01", to: "2026-12-31" }));
    assertEquals(Object.keys(files).sort(), ["balances.csv", "journal.csv", `receipts/1-Miete_Oktober.pdf`]);
    const journal = strFromU8(files["journal.csv"]).split("\r\n");
    assertEquals(journal.length, 4); // head, two lines, the end
    const rent = '2026-10-01;1;"Rent; ""October""";6000;Raumaufwand;1800.00;;8.1;CHF;;;receipts/1-Miete_Oktober.pdf';
    assertEquals(journal[1], rent);
    assertEquals(strFromU8(files["receipts/1-Miete_Oktober.pdf"]), "rent");
  });
});

test("two receipts of an entry with the same name are both exported", async () => {
  await withApp(async (app) => {
    const add = (text: string) => app.dbFiles.add(new File([text], "scan.pdf", { type: "application/pdf" }));
    const lines = [{ account: "6000", amount: 100 }, { account: "1020", amount: -100 }];
    await book(app, { date: "2026-10-01", text: "Rent", lines, files: [await add("one"), await add("two")] });
    const files = unzipSync(await exportBooks(app, { from: "2026-01-01", to: "2026-12-31" }));
    const receipts = Object.keys(files).filter((name) => name.startsWith("receipts/"));
    assertEquals(receipts.map((name) => strFromU8(files[name])).sort(), ["one", "two"]);
  });
});

test("a book in another currency is written in that currency's decimals", async () => {
  await withApp(async (app) => {
    await app.settings.fin.mainCurrency("JPY");
    const lines = [{ account: "6000", amount: 1000 }, { account: "1020", amount: -1000 }];
    await book(app, { date: "2026-10-01", text: "Tokyo", lines });
    const files = unzipSync(await exportBooks(app, { from: "2026-01-01", to: "2026-12-31" }));
    assertStringIncludes(strFromU8(files["journal.csv"]), ";6000;Raumaufwand;1000;;;JPY;");
  });
});

test("the page asks for the period and hands the ZIP over", async () => {
  await withApp(async (app) => {
    const node = backendNode(app, "/backend/export");
    const page = String(await inRequest(app, "http://qino.test/backend/export", () => render(node)));
    assertStringIncludes(page, "data-export");
    const bad = await inRequest(app, "http://qino.test/", () => api(node, { export: { from: "1.1.2026", to: "" } }));
    assertEquals((bad as { ok: boolean }).ok, false);
    const zip = await inRequest(app, "http://qino.test/", () =>
      api(node, { export: { from: "2026-01-01", to: "2026-12-31" } })) as { name: string; data: string };
    assertEquals(zip.name, "books-2026-01-01-2026-12-31.zip");
    assertEquals(Object.keys(unzipSync(Uint8Array.fromBase64(zip.data))).sort(), ["balances.csv", "journal.csv"]);
  });
});

test("a closed year still exports its income and expense", async () => {
  await withApp(async (app) => {
    await book(app, { date: "2026-10-01", text: "Rent", lines: [{ account: "6000", amount: 1000 }, { account: "1020", amount: -1000 }] });
    await close(app, "2026-12-31");
    const files = unzipSync(await exportBooks(app, { from: "2026-01-01", to: "2026-12-31" }));
    const balances = strFromU8(files["balances.csv"]);
    for (const line of ["6000;Raumaufwand;expense;10.00", "1020;"]) assertStringIncludes(balances, line);
  });
});

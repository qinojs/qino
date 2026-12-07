import { test } from "node:test";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { create, issue } from "@qino/qino/fin.invoice";

import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { inputAmount, money, pager, parseAmount, status } from "../mod.ts";
import { backendDashboardWidget, cms } from "../plugin.ts";

const FIN = ["fin.payment", "fin.bank", "fin.payment.qrbill", "fin.invoice"];

test("the overview shows what is open, no module list", async () => {
  await withFinApp(FIN, async (app) => {
    await issue(app, await create(app, { currency: "CHF", lines: [{ name: "Design", price: 10000 }], due: "2020-01-01" }));
    const node = backendNode(app, "/backend/fin"); // without sub-pages, the dashboard stays empty
    const page = String(await inRequest(app, "http://qino.test/backend/fin", () => cms.node.render(node)))
      .replaceAll("\u00a0", " "); // Intl keeps "CHF" and the amount together
    for (const part of [
      "CHF 100.00", // receivable
      '<small class=u2-badge style="background:var(--red)">1</small>', // overdue
    ]) assertStringIncludes(page, part);
    assertEquals(page.includes("<code>fin."), false); // what the modules are is the READMEs' job
  });
});

test("the dashboard widget lists the invoices longest overdue", async () => {
  await withFinApp(FIN, async (app) => {
    await issue(app, await create(app, { currency: "CHF", lines: [{ name: "Late", price: 10000 }], due: "2020-01-01" }));
    await issue(app, await create(app, { currency: "CHF", lines: [{ name: "Later", price: 5000 }], due: "2020-02-01" }));
    await issue(app, await create(app, { currency: "CHF", lines: [{ name: "Not yet", price: 1000 }], due: "2999-01-01" }));
    const node = backendNode(app, "/backend/fin");
    const out = String(await inRequest(app, "http://qino.test/backend/fin", () => backendDashboardWidget(app, node)));
    assertStringIncludes(out, '<small class=u2-badge style="background:var(--red)">2020-01-01</small>');
    assert(out.indexOf("2020-01-01") < out.indexOf("2020-02-01")); // the longest overdue first
    assertEquals(out.includes("2999-01-01"), false);
  });
});

test("a status is said in the request's language, with its colour", async () => {
  await withFinApp(FIN, async (app) => {
    app.languages.setLangs(["en", "de"]);
    const say = (lang: string) => app.t.with({ ns: "fin", lang }, () => status(app, "paid"));
    assertEquals(String(await say("de")), '<small class=u2-badge style="background:var(--green)">bezahlt</small>');
    assertEquals(String(await say("en")), '<small class=u2-badge style="background:var(--green)">paid</small>');
    assertEquals(String(await status(app, "unknown")), "<small class=u2-badge>unknown</small>");
  });
});

test("amounts in their currency's decimals; without a currency as stored", () => {
  assertStringIncludes(money(47226, "CHF"), "472.26");
  assertEquals(money(1000, ""), "1000"); // the decimals are unknown: no guess
  assertEquals([inputAmount(23.45, "CHF"), inputAmount(1000, "JPY"), inputAmount(1000, null), inputAmount(null, "CHF")],
    ["0.2345", "1000", "1000", ""]);
  assertEquals([parseAmount("1'200,50", "CHF"), parseAmount("1000", "JPY")], [120050, 1000]);
});

test("pager: u2-pagination from page 1, the URL's filters kept, nothing for a single page", () => {
  const url = new URL("http://qino.test/backend/fin/invoices?status=open&page=2");
  const out = String(pager("/backend/fin/invoices", url, { page: 2, shown: 100, total: 340, per: 100, span: 7 }));
  assertStringIncludes(out, '<u2-pagination total=4 current=2 href="/backend/fin/invoices?status=open&amp;page=%7Bpage%7D">');
  assertStringIncludes(out, 'href="/backend/fin/invoices?status=open&amp;page=1" rel=prev');
  assertStringIncludes(out, 'href="/backend/fin/invoices?status=open&amp;page=3" rel=next');
  assertStringIncludes(out, "101–200 / 340");
  assertEquals(pager("/x", url, { page: 1, shown: 40, total: 40, per: 100, span: 7 }), "");
});

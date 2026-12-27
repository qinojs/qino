import { test } from "node:test";
import { ApiError } from "@qino/qino";
import { create, document } from "@qino/qino/fin.invoice";
import { assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { cms } from "../plugin.ts";

test("the page shows the settings and saves the CSS the document is printed with", async () => {
  await withFinApp(["fin.payment", "fin.invoice"], async (app) => {
    const node = backendNode(app, "/backend/invoices/settings");
    await inRequest(app, "https://shop.test/backend/invoices/settings", async () => {
      assertStringIncludes(String(await cms.node.render(node)), 'data-settings=fin.invoice');
      // reminders only where their module is installed
      assertEquals(String(await cms.node.render(node)).includes("fin.invoice.reminder"), false);
      const keep = { number: "{year}-{n}", term: "30", proformaNumber: "P{year}-{n}", reminderNumber: "M{year}-{n}" };
      const css = (css: string) => cms.node.api(node, { settings: { module: "fin.invoice", ...keep, css } });
      assertEquals(await css("td > b { color: red }"), { ok: true });
      assertStringIncludes(String(await cms.node.render(node)), "td &gt; b { color: red }");
      // in the document as written, and it cannot leave the style element
      const id = await create(app, { currency: "CHF", lines: [{ name: "Design", price: 100 }] });
      assertStringIncludes(await document(app, id), "td > b { color: red }\n</style>");
      await css("</style><script>");
      assertEquals((await document(app, id)).includes("</style><script>"), false);
    });
  });
});

test("whoever may open the page saves the settings, each checked; reminders where installed", async () => {
  await withFinApp(["fin.payment", "fin.invoice", "fin.invoice.reminder"], async (app) => {
    const node = backendNode(app, "/backend/invoices/settings");
    await inRequest(app, "https://shop.test/backend/invoices/settings", async () => {
      const page = String(await cms.node.render(node));
      assertStringIncludes(page, "data-settings=fin.invoice.reminder");
      assertStringIncludes(page, "{year}"); // the help keeps its placeholders
      const save = (module: string, values: Record<string, string>) => cms.node.api(node, { settings: { module, ...values } });
      const r = app.settings["fin.invoice.reminder"];
      assertEquals(await save("fin.invoice.reminder", { days: "", fees: "0, 20", interest: "", term: "15", issue: "1", send: "" }), { ok: true });
      assertEquals([await r.days, await r.fees, await r.interest, await r.term, await r.issue, await r.send], ["", "0, 20", undefined, 15, true, false]);
      await assertRejects(() => save("fin.invoice.reminder", { days: "10", fees: "zwanzig", term: "10" }), ApiError);
      assertEquals(await r.days, "", "one wrong field: none is saved");
      await assertRejects(() => save("fin.invoice", { number: "", term: "30", proformaNumber: "P", reminderNumber: "M" }), ApiError); // required
      assertEquals(await save("fin.invoice", { number: "R{year}-{n}", term: "20", proformaNumber: "P{n}", reminderNumber: "M{n}", taxRate: "" }), { ok: true });
      assertEquals([await app.settings["fin.invoice"].number, await app.settings["fin.invoice"].term], ["R{year}-{n}", 20]);
      assertEquals(await save("core", { x: "1" }), null); // nothing else
    });
  });
});

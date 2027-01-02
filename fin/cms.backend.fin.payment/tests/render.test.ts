import { test } from "node:test";
import { ingest } from "@qino/qino/fin.bank";
import { create, record } from "@qino/qino/fin.payment";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import api from "../nodeApi.ts";
import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { render } from "../render.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const FIN = ["fin.payment", "fin.bank", "fin.payment.qrbill"];

/** A real app with payments, bank and the QR bill, and a backend node without a CMS around it. */
type As = (url: string, run: (ctx: Ctx) => Promise<unknown>) => Promise<unknown>;

const withApp = (fn: (app: App, as: As, node: Node) => Promise<void>) =>
  withFinApp(FIN, async (app) => {
    await app.settings["fin.payment.qrbill"].iban("CH44 3199 9123 0008 8901 2");
    await fn(app, (url, run) => inRequest(app, url, run), backendNode(app, "/backend/payments"));
  });

test("the overview lists and filters payments and shows the providers with their settings", async () => {
  await withApp(async (app, as, node) => {
    await create(app, { method: "qrbill", amount: 47226, currency: "CHF", ref: "shop.order:1", description: "Order <1>", return: "/" });
    await as("http://qino.test/backend/payments", () => api(node, {
      record: { direction: "out", provider: "cash", amount: "12,50", currency: "chf", ref: "", description: "Kasse" },
    }));
    const all = String(await as("http://qino.test/backend/payments", (ctx) => render(node, { ctx })));
    for (const part of ["Order &lt;1&gt;", "Kasse", "qrbill", "cash", "pending", "QR-bill", "/api/core/settings/fin.payment.qrbill"]) {
      assertStringIncludes(all, part);
    }
    assertStringIncludes(all.replaceAll("\u00a0", " "), "CHF 12.50"); // typed as 12,50
    const paid = String(await as("http://qino.test/backend/payments?status=paid", (ctx) => render(node, { ctx })));
    assertStringIncludes(paid, "Kasse");
    assert(!paid.includes("Order &lt;1&gt;"));
    // an odd page shows the first one, SQL takes no fraction
    assertStringIncludes(String(await as("http://qino.test/backend/payments?page=1.55", (ctx) => render(node, { ctx }))), "Kasse");
  });
});

test("the detail shows every field, the bank lines and the slip; sync asks again", async () => {
  await withApp(async (app, as, node) => {
    const { id } = await create(app, { method: "qrbill", amount: 50000, currency: "CHF", return: "/" });
    const reference = String(await app.db.one`SELECT external_id FROM payment WHERE id = ${id}`);
    await ingest(app, {
      account: "CH4431999123000889012",
      currency: "CHF",
      transactions: [{ id: "1", date: "2026-10-07", amount: 20000, reference, partyName: "Kunde" }],
    });
    const page = String(await as(`http://qino.test/backend/payments?id=${id}`, (ctx) => render(node, { ctx })));
    for (const part of ["processing", reference, "Kunde", "<svg"]) assertStringIncludes(page, part);
    const answer = await as("http://qino.test/", () => api(node, { sync: id })) as { ok: boolean; message: string };
    assertEquals(answer.ok, true);
    assertStringIncludes(answer.message, "processing");
  });
});

test("what cannot be done says so instead of failing", async () => {
  await withApp(async (_app, as, node) => {
    const refund = await as("http://qino.test/", () => api(node, { refund: { id: "999", amount: "" } })) as { ok: boolean };
    assertEquals(refund.ok, false);
    const record = await as("http://qino.test/", () =>
      api(node, { record: { direction: "in", provider: "cash", amount: "abc", currency: "CHF" } })) as { ok: boolean };
    assertEquals(record.ok, false);
  });
});

test("a payment recorded by hand can be canceled from its page; one a provider stands behind cannot", async () => {
  await withApp(async (app, as, node) => {
    const { id: asked } = await create(app, { method: "qrbill", amount: 1000, currency: "CHF", return: "/" });
    const page = (id: unknown) => as(`http://qino.test/backend/payments?id=${id}`, (ctx) => render(node, { ctx })).then(String);
    assert(!(await page(asked)).includes("data-cancel"));
    await as("http://qino.test/", () => api(node, {
      record: { direction: "out", provider: "cash", amount: "5", currency: "CHF", ref: "", description: "Typo" },
    }));
    const id = Number(await app.db.one`SELECT id FROM payment WHERE description = ${"Typo"}`);
    assertStringIncludes(await page(id), `data-cancel="${id}"`);
    const answer = await as("http://qino.test/", () => api(node, { cancel: String(id) })) as { ok: boolean };
    assertEquals(answer.ok, true);
    assertEquals(await app.db.row`SELECT status, paid FROM payment WHERE id = ${id}`, { status: "canceled", paid: 0 });
    assert(!(await page(id)).includes("data-cancel"));
  });
});

test("list and detail show when the money moved, the list else when it was entered", async () => {
  await withApp(async (app, as, node) => {
    const id = await record(app, { direction: "in", provider: "bank", amount: 100, currency: "CHF", date: "2026-12-15" });
    const show = async (query = "") => String(await as(`http://qino.test/backend/payments${query}`, (ctx) => render(node, { ctx })));
    assertStringIncludes(await show(), "<td>2026-12-15");
    assertStringIncludes(await show(`?id=${id}`), "2026-12-15");
    await app.db.exec`UPDATE payment SET date = NULL WHERE id = ${id}`;
    assertStringIncludes(await show(), "<td><u2-time");
  });
});

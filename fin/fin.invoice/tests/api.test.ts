import { test } from "node:test";
import { invoke } from "@qino/qino";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { asUser, users, withFinApp } from "../../tests/app.ts";
import { api } from "../api.ts";
import { attach, create, issue } from "../mod.ts";

import type { App } from "@qino/qino";

const withApp = (fn: (app: App, users: { anna: number; ben: number; boss: number }) => Promise<void>) =>
  withFinApp(["fin.payment", "fin.bank", "fin.payment.qrbill", "fin.invoice"], async (app) => {
    await app.settings["fin.payment.qrbill"].iban("CH44 3199 9123 0008 8901 2");
    await fn(app, await users(app));
  });

const draft = (app: App, usrId: number) =>
  create(app, { currency: "CHF", usrId, internalNote: "pays late", lines: [{ name: "Design", price: 10000 }] });

test("invoices are a superuser's: a user reads and pays not even their own", async () => {
  await withApp(async (app, { anna }) => {
    const id = Number((await issue(app, await draft(app, anna)))?.id);
    const denied = (usrId: number, method: string, path: string, params?: Record<string, unknown>) =>
      assertRejects(() => asUser(app, usrId, () => invoke(api, method, path, params)), Error, "Access denied");
    for (const path of ["/invoices", `/invoice/${id}`, `/invoice/${id}/pdf`, `/invoice/${id}/methods`]) {
      await denied(anna, "GET", path);
      await denied(0, "GET", path);
    }
    await denied(anna, "POST", `/invoice/${id}/pay`, { method: "qrbill" });
    for (const step of ["issue", "cancel", "revise", "creditNote"]) await denied(anna, "POST", `/invoice/${id}/${step}`);
    await denied(anna, "PATCH", `/invoice/${id}`, { text: "x" });
  });
});

test("an invoice's file is for its user once it is issued, not as a draft", async () => {
  await withApp(async (app, { anna, ben }) => {
    const id = await create(app, { direction: "in", currency: "CHF", usrId: anna, lines: [{ name: "Print", price: 10000 }] });
    const file = await app.dbFiles.add(new File(["%PDF"], "bill.pdf", { type: "application/pdf" }));
    await attach(app, id, file);
    const reads = (usrId: number) => asUser(app, usrId, () => file.access());
    assertEquals(await reads(anna), false);
    await issue(app, id);
    assertEquals([await reads(anna), await reads(ben)], [true, false]);
  });
});

test("a superuser does anything: drafts, changes, issues, sees all", async () => {
  await withApp(async (app, { anna, ben, boss }) => {
    const as = <T>(fn: () => Promise<T>) => asUser(app, boss, fn);
    const values = { currency: "CHF", usrId: ben, lines: [{ name: "Hosting", price: 9900 }] };
    const id = await as(() => invoke(api, "POST", "/invoices", values));
    await as(() => invoke(api, "PATCH", `/invoice/${id}`, { lines: [{ name: "Hosting", price: 12000 }] }));
    const issued = await as(() => invoke(api, "POST", `/invoice/${id}/issue`)) as { status: string; total: number };
    assertEquals([issued.status, issued.total], ["open", 12000]);
    const noted = await draft(app, anna);
    const read = await as(() => invoke(api, "GET", `/invoice/${noted}`)) as { internal_note: string };
    assertEquals(read.internal_note, "pays late"); // a superuser reads the note
    assertEquals((await as(() => invoke(api, "GET", "/invoices")) as unknown[]).length, 2); // drafts too
    assertEquals((await as(() => invoke(api, "GET", "/invoices", { usrId: ben })) as unknown[]).length, 1);
    await assertRejects(() => as(() => invoke(api, "GET", "/invoice/99")), Error, "no invoice");
  });
});

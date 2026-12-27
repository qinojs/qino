import { test } from "node:test";
import { create, issue } from "@qino/qino/fin.invoice";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import api from "../nodeApi.ts";
import { backendNode, inRequest, withFinApp } from "../../tests/app.ts";
import { render } from "../render.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const FIN = ["fin.payment", "fin.bank", "fin.bank.camt", "fin.invoice"];

type As = (url: string, run: (ctx: Ctx) => Promise<unknown>) => Promise<unknown>;

const withApp = (fn: (app: App, as: As, node: Node) => Promise<void>) =>
  withFinApp(FIN, async (app) => {
    await fn(app, (url, run) => inRequest(app, url, run), backendNode(app, "/backend/bank"));
  });

const camt = `<Document><BkToCstmrStmt><Stmt><Id>S1</Id>
  <Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
  <Ntry><Amt Ccy="CHF">431.32</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-10-07</Dt></BookgDt><AcctSvcrRef>A</AcctSvcrRef>
    <NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Kunde &amp; Co</Nm></Dbtr></RltdPties><RmtInf><Ustrd>Rechnung</Ustrd></RmtInf></TxDtls></NtryDtls>
  </Ntry>
</Stmt></BkToCstmrStmt></Document>`;

test("a statement is read, its unclaimed line suggests the invoice of its amount, and is assigned", async () => {
  await withApp(async (app, as, node) => {
    const base = "http://qino.test/backend/bank";
    const invoice = Number((await issue(app, await create(app, {
      currency: "CHF", party: { name: "Kunde & Co" }, lines: [{ name: "Design", price: 39900, taxRate: 8.1 }],
    })))?.id);
    const sent = (bytes: Uint8Array) => ({ name: "camt.xml", type: "", data: bytes.toBase64() });
    const xml = sent(new TextEncoder().encode(camt));
    const read = await as(base, () => api(node, { camt: [xml, xml] })) as { ok: boolean; message: string };
    assertEquals(read.ok, true);
    assertStringIncludes(read.message, "1 new lines"); // the second copy adds nothing

    let page = String(await as(`${base}?state=open`, (ctx) => render(node, { ctx })));
    for (const part of ["CH5604835012345678009", "Kunde &amp; Co", "data-assign", `value="fin.invoice:${invoice}"`]) {
      assertStringIncludes(page, part);
    }
    const line = Number(await app.db.one`SELECT id FROM bank_tx`);
    await as(base, () => api(node, { assign: { id: String(line), ref: `fin.invoice:${invoice}` } }));
    assertEquals((await app.db.row`SELECT status FROM invoice WHERE id = ${invoice}`)?.status, "paid");
    page = String(await as(`${base}?state=open`, (ctx) => render(node, { ctx })));
    assert(!page.includes("data-assign"));
    // assigned, the line names its payment and what that is for
    assertStringIncludes(String(await as(base, (ctx) => render(node, { ctx }))), `invoice #${invoice}`);
  });
});

test("a ZIP of camt files, as the UBS sends them, is read like its files", async () => {
  await withApp(async (_, as, node) => {
    const { zipSync } = await import("fflate");
    const zip = zipSync({ "statement.xml": new TextEncoder().encode(camt) });
    const read = await as("http://qino.test/backend/bank", () =>
      api(node, { camt: [{ name: "statements.zip", type: "application/zip", data: zip.toBase64() }] })) as { ok: boolean; message: string };
    assertEquals(read.ok, true);
    assertStringIncludes(read.message, "1 new lines");
  });
});

test("with EBICS linked, the page offers its settings and enrolment; without a connection a step says so", async () => {
  await withFinApp([...FIN, "fin.bank.ebics"], async (app) => {
    const node = backendNode(app, "/backend/bank");
    const page = String(await inRequest(app, "http://qino.test/backend/bank", (ctx) => render(node, { ctx })));
    for (const part of [`source="/api/core/settings/fin.bank.ebics"`, "data-ebics", "value=keys", "value=sync"]) {
      assertStringIncludes(page, part);
    }
    const answer = await inRequest(app, "http://qino.test/backend/bank", () => api(node, { ebics: "keys" })) as { ok: boolean; message: string };
    assertEquals(answer, { ok: false, message: "fin.bank.ebics: no connection configured" });
  });
});

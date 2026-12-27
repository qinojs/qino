import { test } from "node:test";
import { assertEquals, assertRejects, assertThrows } from "@qino/qino/tests";
import { zipSync } from "fflate";

import { parse, ingestZip } from "../mod.ts";
import { withFinApp } from "../../tests/app.ts";

const statement = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.04">
  <BkToCstmrStmt>
    <Stmt>
      <Id>STMT-2026-10-07</Id>
      <Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
      <Ntry>
        <Amt Ccy="CHF">600.00</Amt>
        <CdtDbtInd>CRDT</CdtDbtInd>
        <BookgDt><Dt>2026-10-07</Dt></BookgDt>
        <AcctSvcrRef>ENTRY-1</AcctSvcrRef>
        <NtryDtls>
          <TxDtls>
            <Refs><AcctSvcrRef>TX-1</AcctSvcrRef><EndToEndId>NOTPROVIDED</EndToEndId></Refs>
            <Amt Ccy="CHF">472.26</Amt>
            <CdtDbtInd>CRDT</CdtDbtInd>
            <RltdPties><Dbtr><Nm>Kunde &amp; Co</Nm></Dbtr><DbtrAcct><Id><IBAN>CH93 0076 2011 6238 5295 7</IBAN></Id></DbtrAcct></RltdPties>
            <RmtInf><Strd><CdtrRefInf><Ref>210000000003139471430009017</Ref></CdtrRefInf></Strd></RmtInf>
          </TxDtls>
          <TxDtls>
            <Refs><AcctSvcrRef>TX-2</AcctSvcrRef></Refs>
            <Amt Ccy="CHF">127.74</Amt>
            <RltdPties><Dbtr><Pty><Nm>Muster AG</Nm></Pty></Dbtr></RltdPties>
            <RmtInf><Ustrd>Rechnung 2026-4</Ustrd></RmtInf>
          </TxDtls>
        </NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="CHF">120.00</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><DtTm>2026-10-08T09:12:00</DtTm></BookgDt>
        <AcctSvcrRef>ENTRY-2</AcctSvcrRef>
        <NtryDtls><TxDtls>
          <Refs><EndToEndId>fin-payment-12</EndToEndId></Refs>
          <RltdPties><Cdtr><Nm>Hosting AG</Nm></Cdtr><CdtrAcct><Id><IBAN>DE89370400440532013000</IBAN></Id></CdtrAcct></RltdPties>
        </TxDtls></NtryDtls>
      </Ntry>
      <Ntry>
        <Amt Ccy="CHF">4.50</Amt>
        <CdtDbtInd>DBIT</CdtDbtInd>
        <BookgDt><Dt>2026-10-31</Dt></BookgDt>
        <AddtlNtryInf>Kontoführung</AddtlNtryInf>
      </Ntry>
    </Stmt>
  </BkToCstmrStmt>
</Document>`;

test("a statement becomes its account and lines; batches are split, signs follow debit and credit", () => {
  const [result] = parse(statement);
  assertEquals([result.account, result.currency], ["CH5604835012345678009", "CHF"]);
  assertEquals(result.transactions, [
    {
      id: "TX-1", date: "2026-10-07", amount: 47226, currency: "CHF",
      reference: "210000000003139471430009017", partyName: "Kunde & Co", partyAccount: "CH93 0076 2011 6238 5295 7",
      text: undefined,
    },
    {
      id: "TX-2", date: "2026-10-07", amount: 12774, currency: "CHF",
      reference: undefined, partyName: "Muster AG", partyAccount: undefined, text: "Rechnung 2026-4",
    },
    {
      id: "ENTRY-2:0", date: "2026-10-08", amount: -12000, currency: "CHF",
      reference: "fin-payment-12", partyName: "Hosting AG", partyAccount: "DE89370400440532013000", text: undefined,
    },
    // no reference of the bank: known by day, side, amount and text
    {
      id: "2026-10-31:DBIT:4.50:Kontoführung:1", date: "2026-10-31", amount: -450, currency: "CHF",
      text: "Kontoführung",
    },
  ]);
});

test("financial amounts reject excess precision and invalid digits", () => {
  assertThrows(() => parse(statement.replace("472.26", "472.261")), Error, "excess decimal places");
  assertThrows(() => parse(statement.replace("472.26", "not-a-number")), Error, "invalid amount");
});

test("a notification reads alike, prefixed elements and currencies with other decimals too", () => {
  const xml = `<c:Document xmlns:c="urn:iso:std:iso:20022:tech:xsd:camt.054.001.08"><c:BkToCstmrDbtCdtNtfctn><c:Ntfctn>
    <c:Id>N1</c:Id><c:Acct><c:Id><c:IBAN>KW81CBKU0000000000001234560101</c:IBAN></c:Id><c:Ccy>KWD</c:Ccy></c:Acct>
    <c:Ntry><c:Amt Ccy="KWD">1.5</c:Amt><c:CdtDbtInd>CRDT</c:CdtDbtInd><c:BookgDt><c:Dt>2026-10-07</c:Dt></c:BookgDt>
      <c:AcctSvcrRef>K-1</c:AcctSvcrRef></c:Ntry>
  </c:Ntfctn></c:BkToCstmrDbtCdtNtfctn></c:Document>`;
  const [result] = parse(xml);
  assertEquals(result.account, "KW81CBKU0000000000001234560101");
  assertEquals(result.transactions.map((t) => [t.id, t.amount]), [["K-1", 1500]]); // KWD has three decimals
});

test("without the bank's reference, an entry is known by what it says: in both documents alike", () => {
  const doc = (kind: string, id: string) => `<Document><BkToCstmr><${kind}><Id>${id}</Id>
    <Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
    ${[1, 1, 2].map((n) => `<Ntry><Amt Ccy="CHF">${n}0.00</Amt><CdtDbtInd>CRDT</CdtDbtInd>
      <BookgDt><Dt>2026-10-07</Dt></BookgDt><AddtlNtryInf>Twint</AddtlNtryInf></Ntry>`).join("")}
  </${kind}></BkToCstmr></Document>`;
  const ids = (xml: string) => parse(xml)[0].transactions.map((t) => t.id);
  const statement = ids(doc("Stmt", "S-1"));
  assertEquals(ids(doc("Ntfctn", "N-1")), statement); // the same lines, though the documents differ
  assertEquals(new Set(statement).size, 3); // two alike in one document are two
});

test("a notification settles only booked entries; a reversal is an ordinary line", () => {
  const entry = (status: string, id: string, sign = "CRDT", reversal = "") => `<Ntry><Amt Ccy="CHF">10.00</Amt>
    <CdtDbtInd>${sign}</CdtDbtInd>${reversal}<Sts><Cd>${status}</Cd></Sts><BookgDt><Dt>2026-10-07</Dt></BookgDt>
    <AcctSvcrRef>${id}</AcctSvcrRef></Ntry>`;
  const xml = `<Document><BkToCstmrDbtCdtNtfctn><Ntfctn>
    <Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
    ${entry("PDNG", "pending")}${entry("BOOK", "booked")}${entry("BOOK", "reversed", "DBIT", "<RvslInd>true</RvslInd>")}
  </Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
  assertEquals(parse(xml)[0].transactions.map((tx) => [tx.id, tx.amount]), [["booked", 1000], ["reversed", -1000]]);
});

test("a ZIP imports its credits once and rejects unexpected entries", async () => {
  await withFinApp(["fin.payment", "fin.bank", "fin.bank.camt"], async (app) => {
    const xml = `<Document><BkToCstmrDbtCdtNtfctn><Ntfctn><Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
      <Ntry><Amt Ccy="CHF">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Sts><Cd>BOOK</Cd></Sts><BookgDt><Dt>2026-10-07</Dt></BookgDt><AcctSvcrRef>A1</AcctSvcrRef></Ntry>
    </Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
    const zip = zipSync({ "advice.xml": new TextEncoder().encode(xml) });
    assertEquals(await ingestZip(app, zip), { added: 1, matched: 0 });
    assertEquals(await ingestZip(app, zip), { added: 0, matched: 0 });
    await assertRejects(() => ingestZip(app, zipSync({ "notes.txt": new TextEncoder().encode("x") })), Error, "ZIP entry");
  });
});

test("anything else is refused", () => {
  assertThrows(() => parse("<Document><Other/></Document>"), Error, "camt.053");
});

test("a text the bank says per transaction and per entry is kept once", () => {
  const xml = `<Document><BkToCstmrDbtCdtNtfctn><Ntfctn><Id>N1</Id><Acct><Id><IBAN>CH5604835012345678009</IBAN></Id><Ccy>CHF</Ccy></Acct>
    <Ntry><Amt Ccy="CHF">520.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-30</Dt></BookgDt><AcctSvcrRef>E1</AcctSvcrRef>
      <AddtlNtryInf>Credit QR reference</AddtlNtryInf>
      <NtryDtls><TxDtls><Refs><AcctSvcrRef>T1</AcctSvcrRef></Refs><Amt Ccy="CHF">520.00</Amt>
        <AddtlTxInf>Credit QR reference</AddtlTxInf></TxDtls></NtryDtls></Ntry>
  </Ntfctn></BkToCstmrDbtCdtNtfctn></Document>`;
  assertEquals(parse(xml)[0].transactions.map((t) => t.text), ["Credit QR reference"]);
});

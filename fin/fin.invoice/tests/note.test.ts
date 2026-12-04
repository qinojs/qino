import { test } from "node:test";
import { assertEquals, assertRejects } from "@std/assert";

import { withFinApp } from "../../tests/app.ts";
import { create, document, issue, revise, update } from "../mod.ts";

test("internal note: ours alone, never printed, changeable once issued; a revision keeps it", async () => {
  await withFinApp(["fin.payment", "fin.invoice"], async (app) => {
    const lines = [{ name: "Design", price: 10000 }];
    const id = await create(app, { currency: "CHF", internalNote: "paid in cash, ask Anna", lines });
    await issue(app, id);
    const note = () => app.db.one`SELECT internal_note FROM invoice WHERE id = ${id}`;
    assertEquals(await note(), "paid in cash, ask Anna");
    assertEquals(String(await document(app, id)).includes("ask Anna"), false); // never printed
    await update(app, id, { internalNote: "  agreed by phone  " }); // issued: the note still changes
    assertEquals(await note(), "agreed by phone");
    await assertRejects(() => update(app, id, { internalNote: "x", text: "y" })); // nothing else does
    const draft = await revise(app, id);
    assertEquals(await app.db.one`SELECT internal_note FROM invoice WHERE id = ${draft}`, "agreed by phone");
    await update(app, id, { internalNote: "" }); // empty clears it
    assertEquals(await note(), null);
  });
});

import { test } from "node:test";
import { assertEquals, assertRejects } from "@qino/qino/tests";
import { lines, creditNote, issue, setSent, update } from "@qino/qino/fin.invoice";
import { record } from "@qino/qino/fin.payment";
import { cart } from "@qino/qino/cms.shop";

import { asVisitor, withShop } from "../../tests/app.ts";

import type { Product } from "@qino/qino/cms.shop";

test("a placed order is invoiced one to one, the paid invoice pays the order", async () => {
  await withShop(["cms.shop.invoice"], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product, { quantity: 2 });
      await order.setParty("bill", { name: "Anna Muster", address: { addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
      const invoice = (await app.db.row`SELECT * FROM invoice WHERE ref = ${"cms.shop:" + order.$id}`)!;
      assertEquals([invoice.status, Number(invoice.total)], ["open", 4900]);
      await record(app, { direction: "in", provider: "cash", amount: 4900, currency: "CHF", ref: `fin.invoice:${invoice.id}` });
      assertEquals(order.status, "paid");
    });
  });
});

test("a canceled order cancels its invoice", async () => {
  await withShop(["cms.shop.invoice"], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      await order.setParty("bill", { name: "Anna Muster", address: { addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
      await order.cancel();
      assertEquals(await app.db.one`SELECT status FROM invoice WHERE ref = ${"cms.shop:" + order.$id}`, "canceled");
    });
  });
});

test("a part given back pays no order; refused to cancel, order and stock stay", async () => {
  await withShop(["cms.shop.stock", "cms.shop.invoice"], async (app) => {
    await app.db.table("shop_product").update({ id: 10, stock: 10 });
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product, { quantity: 2 });
      await order.setParty("bill", { name: "Anna Muster", address: { addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
      const invoice = Number(await app.db.one`SELECT id FROM invoice WHERE ref = ${"cms.shop:" + order.$id}`);
      const note = await creditNote(app, invoice);
      const [line] = await lines(app, note);
      await update(app, note, { lines: [{ name: String(line.name), quantity: -1, price: Number(line.price), taxRate: Number(line.tax_rate) }] });
      await issue(app, note);
      assertEquals(order.status, "ordered");

      await setSent(app, invoice, "2026-12-01");
      await assertRejects(() => order.cancel(), Error, "partly credited");
      const row = () => app.db.row`SELECT o.status, p.stock FROM shop_order o, shop_product p WHERE o.id = ${order.$id} AND p.id = 10`;
      assertEquals(await row(), { status: "ordered", stock: 8 });
      assertEquals([order.status, (await app.db.table("shop_product").get<Product>(10))!.stock], ["ordered", 8]);
    });
  });
});

import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";
import { cart } from "@qino/qino/cms.shop";

import { asVisitor, withShop } from "../../tests/app.ts";
import { api } from "../plugin.ts";

import type { Order, Product } from "@qino/qino/cms.shop";

const off = async (order: Order) => (await order.extras()).find((x) => x.key === "coupon")?.price;
const redeem = (order: Order, code: string) => { order.coupon = code; order.forget(); };

test("a percentage of the regular prices, an amount up to the order's cost, used up by paying", async () => {
  await withShop(["cms.shop.coupon"], async (app) => {
    const table = app.db.table("shop_coupon"), now = Math.floor(Date.now() / 1000);
    await table.insert({ code: "TEN", title: "10", type: "percent", value: 10 });
    await table.insert({ code: "FIVE", title: "5", type: "money", value: 5 });
    await table.insert({ code: "BIG", title: "99", type: "money", value: 99, constant: true });
    await table.insert({ code: "OLD", title: "old", type: "percent", value: 50, end: now - 3 * 86400 });
    await table.insert({ code: "ONCE", title: "once", type: "percent", value: 10, once: true });
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    const anna = { name: "Anna", email: "anna@example.test", address: { addressCountry: "CH" } };
    let once: Order | undefined;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      redeem(order, "TEN");
      assertEquals(await off(order), -245);
      redeem(order, "BIG");
      assertEquals(await off(order), -2450, "not more than it costs");
      redeem(order, "OLD");
      assertEquals(await off(order), undefined);
      redeem(order, "FIVE");
      assertEquals(await off(order), -500);
      await order.setParty("bill", anna);
      assertEquals((await order.place()).ok, true);
      assertEquals(Number(await app.db.one`SELECT value FROM shop_coupon WHERE code = ${"FIVE"}`), 0);
      await order.cancel();
      assertEquals(Number(await app.db.one`SELECT value FROM shop_coupon WHERE code = ${"FIVE"}`), 5, "canceled: the amount is back");
    });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      await order.setParty("bill", anna);
      redeem(order, "ONCE");
      assertEquals(await off(order), -245);
      await order.place();
      once = order;
    });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      await order.setParty("bill", anna);
      redeem(order, "ONCE");
      assertEquals(await off(order), undefined, "the same email has used it");
    });
    await once!.cancel();
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      await order.setParty("bill", anna);
      redeem(order, "ONCE");
      assertEquals(await off(order), -245, "a canceled order did not use it");
      const before = await app.db.query`SELECT code, value FROM shop_coupon ORDER BY code`;
      redeem(order, "FIVE");
      assertEquals(await off(order), -500);
      await order.cancel();
      assertEquals(await app.db.query`SELECT code, value FROM shop_coupon ORDER BY code`, before, "a canceled cart gives nothing back");
    });
  });
});

test("a coupon used up already is not taken, an order never costs less than nothing", async () => {
  await withShop(["cms.shop.coupon"], async (app) => {
    const table = app.db.table("shop_coupon");
    await table.insert({ code: "EMPTY", title: "0", type: "money", value: 0 });
    await table.insert({ code: "ONCE", title: "once", type: "percent", value: 10, once: true });
    await table.insert({ code: "MUCH", title: "200", type: "percent", value: 200 });
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    const anna = { name: "Anna", email: "anna@example.test", address: { addressCountry: "CH" } };
    for (const ok of [true, false]) {
      await asVisitor(app, async (ctx) => {
        const order = (await cart(ctx))!;
        await order.add(product);
        await order.setParty("bill", anna);
        const put = (code: string) => api.redeem.put!.execute({ code }, ctx);
        assertEquals(await put("EMPTY"), { ok: false });
        assertEquals(await put("MUCH"), { ok: true });
        assertEquals(await off(order), -2450);
        assertEquals(await put("ONCE"), { ok });
        if (ok) await order.place();
      });
    }
  });
});

test("a percentage leaves out what is reduced, not what has a price of its own in a currency", async () => {
  await withShop(["cms.shop.coupon", "cms.shop.price.currency", "cms.shop.price.discount"], async (app) => {
    await app.db.table("shop_coupon").insert({ code: "TEN", title: "10", type: "percent", value: 10 });
    await app.db.table("shop_price").insert({ product_id: 10, variant_id: 0, currency: "CHF", price: 2000 });
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      redeem(order, "TEN");
      assertEquals(await off(order), -200);
      await app.db.table("shop_discount").insert({ node_id: 10, factor: 0.9 });
      await order.reprice();
      assertEquals(await off(order), undefined);
    });
  });
});

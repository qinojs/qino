import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";
import { cart } from "@qino/qino/cms.shop";

import { asVisitor, withShop } from "../../tests/app.ts";

import type { Product } from "@qino/qino/cms.shop";
import type {} from "../plugin.ts"; // its column on the product

test("stock blocks what is not there and is taken off when ordered; none is not kept", async () => {
  await withShop(["cms.shop.stock"], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      assertEquals(Object.keys(await product.errors()), [], "no stock kept: always there");
      product.stock = 0;
      assertEquals(Object.keys(await product.errors()), ["out of stock"]);
      const variant = await app.db.table("shop_variant").insert({ product_id: 10, stock: 2 });
      assertEquals(Object.keys(await product.errors()), []); // in stock as its variants are
      const order = (await cart(ctx))!;
      const line = await order.add(product, { variant: await product.variant(variant), quantity: 3 });
      assertEquals(Object.keys(await line.errors()), ["out of stock"]);
      assertEquals(await line.solve("nothing"), false);
      assertEquals(await line.solve("set quantity"), true); // the way out it offers: what is left
      assertEquals(Number(line.quantity), 2);
      assertEquals(Object.keys(await line.solutions()), []);
      const other = await order.add(product, { variant: await product.variant(variant), data: { color: "red" } });
      assertEquals(Object.keys(await line.errors()), ["out of stock"], "both lines take from the same stock");
      await order.remove(other);
      assertEquals(Object.keys(await line.errors()), []);
      await order.setParty("bill", { name: "Anna", address: { addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
      assertEquals(Number((await product.variant(variant))!.$get("stock")), 0);
      await order.cancel();
      assertEquals(Number((await product.variant(variant))!.$get("stock")), 2, "canceled: back in stock");
    });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!, variant = [...await product.variants()][0];
      await order.add(product, { variant });
      await order.cancel();
      assertEquals(Number(variant.$get("stock")), 2, "a cart never took any");
    });
  });
});

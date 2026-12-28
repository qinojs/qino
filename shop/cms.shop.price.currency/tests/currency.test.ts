import { test } from "node:test";
import { cart } from "@qino/qino/cms.shop";
import { assertEquals } from "@qino/qino/tests";

import { asVisitor, withShop } from "../../tests/app.ts";

import type { Product } from "@qino/qino/cms.shop";

test("cms.shop.price.currency: fixed currency price overrides factor conversion for product and variant", async () => {
  await withShop(["cms.shop.price.currency"], async (app) => {
    await app.db.table("shop_currency").update({ id: "EUR", active: true, factor: 1.1 });
    const variantId = Number(await app.db.table("shop_variant").insert({ product_id: 10, price: 3000 }));
    await app.db.table("shop_price").insert({ product_id: 10, variant_id: 0, currency: "EUR", price: 2200 });
    await app.db.table("shop_price").insert({ product_id: 10, variant_id: variantId, currency: "EUR", price: 2900 });

    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      const product = (await app.db.table("shop_product").get<Product>(10))!;
      await order.add(product);
      await order.add(product, { variant: await product.variant(variantId) });
      await order.setCountry("DE");
      assertEquals(order.currency, "EUR");
      assertEquals((await order.lines()).map((l) => l.price), [2200, 2900]);

      // Back to CHF (no fixed price row): uses base product/variant prices
      await order.setCountry("CH");
      assertEquals((await order.lines()).map((l) => l.price), [2450, 3000]);
    });
  });
});

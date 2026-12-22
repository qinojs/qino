import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";
import { cart } from "@qino/qino/cms.shop";

import { asVisitor, withShop } from "../../tests/app.ts";

import type { Product } from "@qino/qino/cms.shop";

test("shipping by the products: each line the rate of the step its amount reaches, summed", async () => {
  await withShop(["cms.shop.shipping.product"], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      const line = await order.add(product, { quantity: 50 });
      assertEquals(await order.shippings(), [], "no rates: not offered");
      for (const [min_quantity, price] of [[1, 700], [100, 900], [500, 1500]]) {
        await app.db.table("shop_shipping_product").insert({ product_id: 10, min_quantity, price });
      }
      order.forget();
      assertEquals((await order.shippings()).map((m) => m.name), ["product"]);
      assertEquals(await order.shippingCost(), 700);
      await line.setQuantity(500);
      assertEquals(await order.shippingCost(), 1500);

      // Two lines of the same product with different quantities (separate steps)
      await app.db.table("shop_shipping_product").insert({ product_id: 10, min_quantity: 10, price: 800 });
      await app.db.table("shop_order_line").insert({ order_id: order.$id, product_id: 10, quantity: 100, price: 1000, title: "Second" });
      order.forget();
      assertEquals(await order.shippingCost(), 1500 + 900);

      // Quantity below the first step costs 0
      await app.db.exec`DELETE FROM shop_shipping_product WHERE min_quantity = 1`;
      await line.setQuantity(5);
      order.forget();
      assertEquals(await order.shippingCost(), 0 + 900);
    });
  });
});

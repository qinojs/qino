import { sql } from "@qino/qino";

import type { App } from "@qino/qino";
import type { Order, ShippingProvider } from "@qino/qino/cms.shop";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

/** Delivery by the products: every line adds the rate of its product for its amount. */
export const shippingProvider: ShippingProvider = {
  name: "product",

  // offered where a product of the order has rates
  async methods(app: App, order: Order) {
    const ids = (await order.lines()).map((l) => l.product_id);
    if (!ids.length || await app.db.one`SELECT 1 FROM shop_shipping_product WHERE ${sql.in("product_id", ids)} LIMIT 1` == null) return [];
    return [{ name: "", label: "" }]; // what the customer reads: cms.shop's labels
  },

  all: () => [{ name: "", label: "" }],

  async cost(app: App, order: Order) {
    const lines = await order.lines();
    const ids = [...new Set(lines.map((l) => l.product_id))];
    if (!ids.length) return 0;
    const rows = await app.db.query`SELECT product_id, min_quantity, price FROM shop_shipping_product WHERE ${sql.in("product_id", ids)} ORDER BY min_quantity DESC`;
    const rates = new Map<string, { min: number; price: number }[]>();
    for (const r of rows) rates.getOrInsert(String(r.product_id), []).push({ min: Number(r.min_quantity), price: Number(r.price) });
    let cost = 0;
    for (const l of lines) {
      const qty = Number(l.quantity);
      cost += rates.get(String(l.product_id))?.find((r) => r.min <= qty)?.price ?? 0;
    }
    return cost;
  },
};

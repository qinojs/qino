import { test } from "node:test";
import { assertEquals } from "@qino/qino/tests";

import { withShop } from "../../../shop/tests/app.ts";
import { install, method } from "../plugin.ts";

test("migrate_shp3: maps legacy shipping and payment method names", () => {
  assertEquals(method("by_weight_and_country_a"), "weight.a");
  assertEquals(method("saferpay.VISA"), "saferpay.visa");
  assertEquals(method("saferpay.*"), "saferpay");
  assertEquals(method("invoice"), "qrbill");
  assertEquals(method("custom_provider"), "custom_provider");
});

test("migrate_shp3: migrates currencies, products, variants, placed orders, and is idempotent", async () => {
  await withShop([], async (app) => {
    const db = app.db;
    await db.exec`DELETE FROM shop_product`;
    await db.exec`CREATE TABLE shp3_currency (id TEXT PRIMARY KEY, factor REAL, active INTEGER, main INTEGER, smallest REAL, smallest_closing REAL)`;
    await db.exec`CREATE TABLE shp3_product (id INTEGER PRIMARY KEY, price REAL, weight INTEGER, mpn TEXT)`;
    await db.exec`CREATE TABLE shp3_product_variant (id INTEGER PRIMARY KEY, product_id INTEGER, price REAL, weight INTEGER, mpn TEXT)`;
    await db.exec`CREATE TABLE shp3_order (
      id INTEGER PRIMARY KEY, usr_id INTEGER, currency TEXT, lang TEXT, cost REAL, paid REAL,
      time_created INTEGER, time_ordered INTEGER, time_paid INTEGER, invoice_id INTEGER,
      shipping TEXT, payment TEXT, bill_firstname TEXT, bill_lastname TEXT, bill_street TEXT,
      bill_zip TEXT, bill_city TEXT, bill_country TEXT, bill_email TEXT,
      ship_unlike_bill INTEGER, ship_street TEXT, ship_country TEXT
    )`;
    await db.exec`CREATE TABLE shp3_order_item (id INTEGER PRIMARY KEY, order_id INTEGER, product_id INTEGER, title TEXT, description TEXT, quantity INTEGER, price REAL, vat_rate REAL, config TEXT)`;
    await db.exec`CREATE TABLE shp3_order_item_generated (order_id INTEGER, sort INTEGER, name TEXT, title TEXT, price REAL, vat_rate REAL)`;

    await db.exec`INSERT INTO shp3_currency VALUES ('CHF', 1, 1, 1, 0.05, 0.05), ('EUR', 1.05, 1, 0, 0.01, 0.01)`;
    await db.exec`INSERT INTO shp3_product VALUES (20, 19.50, 400, 'SKU-20')`;
    await db.exec`INSERT INTO shp3_product_variant VALUES (21, 20, 25.00, 450, 'SKU-20-L')`;
    // One placed paid order and one unplaced cart (time_ordered = 0)
    await db.exec`INSERT INTO shp3_order VALUES (
      100, 0, 'CHF', 'de', 43.00, 43.00, 1700000000, 1700000100, 1700000200, 0,
      'by_weight_and_country_a', 'saferpay.VISA', 'Anna', 'Muster', 'Hauptstrasse 1', '3280', 'Murten', 'CH', 'Anna@Example.test', 0, '', ''
    )`;
    await db.exec`INSERT INTO shp3_order VALUES (
      101, 0, 'CHF', 'de', 19.90, 0, 1700000000, 0, 0, 0, '', '', '', '', '', '', '', '', '', 0, '', ''
    )`;
    await db.exec`INSERT INTO shp3_order_item VALUES (1, 100, 20, 'Cup', '<div>Blue &amp; white</div>', 2, 19.50, NULL, '{"shp3_variant":21}')`;
    await db.exec`INSERT INTO shp3_order_item_generated VALUES (100, 1, 'mwst 8.1', 'MwSt', 3.22, 8.1)`;

    await install({ app });
    await install({ app }); // second run is a no-op

    const product = await db.row`SELECT id, price, weight, sku FROM shop_product WHERE id = 20`;
    assertEquals(product, { id: 20, price: 1950, weight: 400, sku: "SKU-20" });
    assertEquals(Number(await db.one`SELECT COUNT(*) FROM shop_variant WHERE product_id = 20`), 1);

    // Only placed order 100 is migrated (cart 101 skipped), tax_included=false because of mwst line, charged total kept
    assertEquals(Number(await db.one`SELECT COUNT(*) FROM shop_order`), 1);
    const order = await db.row`SELECT id, status, currency, tax_included, shipping, payment, total, email FROM shop_order WHERE id = 100`;
    assertEquals(order, {
      id: 100, status: "paid", currency: "CHF", tax_included: 0,
      shipping: "weight.a", payment: "saferpay.visa", total: 4300, email: "anna@example.test",
    });
    const line = await db.row`SELECT variant_id, description, quantity, price, tax_rate FROM shop_order_line WHERE order_id = 100`;
    assertEquals(line, { variant_id: 21, description: "Blue & white", quantity: 2, price: 1950, tax_rate: 8.1 });
  });
});

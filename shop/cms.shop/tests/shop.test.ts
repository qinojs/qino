import { test } from "node:test";
import { invoke } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { record } from "@qino/qino/fin.payment";
import { assertEquals } from "@qino/qino/tests";

import { asVisitor, withShop } from "../../tests/app.ts";
import { api } from "../api.ts";
import { cart } from "../mod.ts";
import { stepUrl } from "../lib/steps.ts";

import type { Product } from "../mod.ts";

test("a cart prices its lines, a variant its own price, totals as fin computes them", async () => {
  await withShop([], async (app) => {
    const variant = await app.db.table("shop_variant").insert({ product_id: 10, price: 3000, weight: 900 });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      assertEquals([order.country, order.currency, !!order.tax_included], ["CH", "CHF", true]);
      const product = (await app.db.table("shop_product").get<Product>(10))!;
      await order.add(product, { quantity: 2 });
      await order.add(product, { variant: await product.variant(variant), quantity: 1 });
      await order.add(product, { quantity: 1 }); // same product, no variant: the amount rises
      const lines = await order.lines();
      assertEquals(lines.map((l) => [l.quantity, l.price]), [[3, 2450], [1, 3000]]);
      assertEquals(await order.weight(), 3 * 500 + 900);
      const { total, tax } = await order.totals();
      assertEquals(total, 3 * 2450 + 3000);
      assertEquals(tax, Math.round(10350 * 8.1 / 108.1));
    });
  });
});

test("the country decides tax and currency; nothing is placed without an address", async () => {
  await withShop([], async (app) => {
    await app.db.table("shop_currency").update({ id: "EUR", active: true, factor: 1.06 });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      await order.setCountry("DE");
      assertEquals(order.currency, "EUR");
      assertEquals((await order.lines())[0].price, 2450 * 1.06);
      assertEquals(Object.keys((await order.place()).errors), ["has address"]);

      await order.setParty("bill", { name: "Anna Muster", address: { addressCountry: "CH", postalCode: "3280" } });
      assertEquals([order.country, order.currency], ["CH", "CHF"]);
      const placed = await order.place();
      assertEquals(placed.ok, true);
      assertEquals(order.status, "ordered");
      assertEquals(order.total, 2450);
      assertEquals((await order.lines())[0].tax_rate, 8.1);
    });
  });
});

test("what every price asks is cached until its table changes; a cart forgets per request", async () => {
  await withShop(["cms.shop.minimum"], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    assertEquals(await product.taxRate("CH"), 8.1);
    await app.db.table("country").update({ id: "CH", shop_tax_rate: 7.7 });
    assertEquals(await product.taxRate("CH"), 7.7);
    await app.db.table("shop_product_tax").insert({ product_id: 10, country: "CH", rate: 2.6 });
    assertEquals(await product.taxRate("CH"), 2.6);

    const ctx = await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      assertEquals((await order.extras()).length, 0);
      return ctx;
    });
    // a minimum set meanwhile: the next request of the same visitor sees the surcharge
    await app.db.table("shop_currency").update({ id: "CHF", minimum: 5000, minimum_surcharge: 500 });
    ctx.state = {}; // a new request: per-request state starts empty, the session stays
    await asVisitor(app, async (ctx) => {
      assertEquals((await (await cart(ctx))!.extras()).map((x) => x.key), ["minimum"]);
    }, ctx);
  });
});

test("a request looks its cart up once; what was worked out from it stays", async () => {
  await withShop([], async (app) => {
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      const lines = await order.lines();
      assertEquals(await (await cart(ctx, false))!.lines() === lines, true); // every cart widget asks
    });
  });
});

test("an open cart keeps pricing as it was opened, with or without tax", async () => {
  await withShop([], async (app) => {
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await app.settings["cms.shop"].taxIncluded(false); // the shop switches, the cart stays gross
      const product = (await app.db.table("shop_product").get<Product>(10))!;
      assertEquals((await product.prices({ order })).gross, 2450);
      assertEquals((await product.prices()).gross, 2450 * 1.081); // no order: the shop's say
    });
  });
});

test("a price knows the line it is for: the first one of a product at half", async () => {
  await withShop([], async (app) => {
    const variant = await app.db.table("shop_variant").insert({ product_id: 10 });
    // deno-lint-ignore no-explicit-any -- payloads are declared by cms.shop
    app.on("shop:price-discount" as never, (async (e: any) => {
      if (e.line && (await e.order.lines())[0] === e.line) e.price /= 2;
    }) as never);
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      const product = (await app.db.table("shop_product").get<Product>(10))!;
      await order.add(product);
      await order.add(product, { variant: await product.variant(variant) });
      assertEquals((await order.lines()).map((l) => l.price), [1225, 2450]);
      await order.setParty("bill", { name: "Anna", email: "Anna@Example.test" });
      assertEquals(order.email, "anna@example.test", "the billing email, to find the orders by");
    });
  });
});

test("the total to pay lands on the currency's step, the difference a line of its own", async () => {
  await withShop([], async (app) => {
    await app.db.table("shop_currency").update("CHF", { closing: 5 });
    await app.db.table("shop_product").update(10, { price: 1003 });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      assertEquals((await order.totals()).total, 1005);
      assertEquals((await order.extras()).map((x) => [x.key, x.price, x.taxRate]), [["rounding", 2, 0]]);
    });
  });
});

test("a payment that does not start leaves the order standing, and only its owner can try again", async () => {
  await withShop([], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    app.on("shop:payments", (e: { methods: unknown[] }) => { e.methods = [{ name: "x", label: "X" }]; });
    let tried = 0;
    app.on("shop:pay", () => { tried++; throw new Error("provider down"); });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add(product);
      await order.setParty("bill", { name: "Anna", address: { addressCountry: "CH" } });
      const placed = await invoke(api, "POST", "/cart/order", { return: "/done" }) as Record<string, unknown>;
      assertEquals([placed.ok, placed.paymentFailed, order.status], [true, true, "ordered"]);
      assertEquals((await invoke(api, "POST", `/order/${order.$id}/pay`, { return: "/done" }) as Record<string, unknown>).paymentFailed, true);
      assertEquals(tried, 2);
    });
    const id = String(await app.db.one`SELECT id FROM shop_order WHERE status = 'ordered'`);
    await asVisitor(app, async () => { // a stranger, with a session of its own
      assertEquals(await invoke(api, "POST", `/order/${id}/pay`, { return: "/done" }), { error: "not your order" });
      assertEquals(tried, 2);
    });
  });
});

test("an order goes where its address is, is placed once, takes a variant if there are any, and pays back to this site", async () => {
  await withShop([], async (app) => {
    const product = (await app.db.table("shop_product").get<Product>(10))!;
    let back = "";
    app.on("shop:payments", (e: { methods: unknown[] }) => { e.methods = [{ name: "x", label: "X" }]; });
    app.on("shop:pay", (e: { payment: { return: string } }) => { back = e.payment.return; throw new Error("no provider"); });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      const line = await order.add(product);
      await order.setParty("bill", { name: "Anna", address: { addressCountry: "CH" } });
      await order.setCountry("DE"); // chosen after the address: the address wins
      const variant = await app.db.table("shop_variant").insert({ product_id: 10, price: 3000 });
      assertEquals(Object.keys(await line.errors()), ["no variant"]);
      await app.db.table("shop_variant").delete(variant);
      const placed = await Promise.allSettled([
        invoke(api, "POST", "/cart/order", { return: "https://evil.example/" }),
        invoke(api, "POST", "/cart/order", { return: "/done" }),
      ]);
      assertEquals(placed.map((p) => p.status), ["fulfilled", "rejected"], "a second click places nothing");
      assertEquals([order.country, order.status, back], ["CH", "ordered", "http://shop.test/"]);
      assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM shop_order_line WHERE order_id = ${order.$id}`), 1);
      await invoke(api, "POST", `/order/${order.$id}/pay`, { return: "/done" });
      assertEquals(back, "http://shop.test/done");
    });
  });
});

test("a checkout step to a deleted page links nowhere instead of to a 404", async () => {
  await withShop([], async (app) => {
    await asVisitor(app, async () => {
      const node = await cms(app).node(10);
      assertEquals(await stepUrl(node, 999, "next"), "");
      assertEquals((await stepUrl(node, 10, "next")) !== "", true);
    });
  });
});

test("a placed order keeps its currency once the shop switched it off; money in another does not pay it", async () => {
  await withShop([], async (app) => {
    const currencies = app.db.table("shop_currency");
    await currencies.update({ id: "EUR", active: true, factor: 1.06 });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      await order.setParty("bill", { name: "Anna", address: { addressCountry: "DE" } });
      assertEquals((await order.place()).ok, true);
      await currencies.update({ id: "EUR", active: false });
      assertEquals((await order.currencyRow())?.$id, "EUR");
      const pay = (currency: string) =>
        record(app, { direction: "in", provider: "bank", amount: Number(order.total), currency, ref: `cms.shop:${order.$id}` });
      await pay("CHF");
      assertEquals(order.status, "ordered");
      await pay("EUR");
      assertEquals(order.status, "paid");
    });
    // switched off while still a cart: ordered in the currency it is priced in
    await currencies.update({ id: "EUR", active: true });
    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      await order.setParty("bill", { name: "Berta", address: { addressCountry: "DE" } });
      await order.setCurrency("EUR");
      await currencies.update({ id: "EUR", active: false });
      assertEquals([(await order.place()).ok, order.currency], [true, "CHF"]);
    });
  });
});

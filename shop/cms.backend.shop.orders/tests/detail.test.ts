import { test } from "node:test";
import { assert, assertStringIncludes } from "@qino/qino/tests";
import { Ctx } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";

import { asVisitor, withShop } from "../../tests/app.ts";
import { cms as plugin } from "../plugin.ts";

test("an order's articles lead to the product in the backend and online, as far as they are there", async () => {
  await withShop(["cms.backend", "cms.backend.shop", "cms.backend.shop.orders", "cms.backend.shop.products"], async (app) => {
    await app.db.table("page").insert({ id: 11, name: "Old cup", access: 1, online_start: 1, online_end: 2 });
    await app.db.table("shop_product").insert({ id: 11, price: 100 });
    await app.db.table("shop_order").insert({ id: 1, status: "ordered", currency: "CHF", total: 300, ordered: 1, bill: JSON.stringify({ name: "Acme", organization: "Acme", givenName: "Ann", familyName: "Lee" }) });
    for (const [product_id, name] of [[10, "Cup"], [11, "Offline"], [999, "Gone"]] as const) {
      await app.db.table("shop_order_line").insert({ order_id: 1, product_id, name, quantity: 1, price: 100 });
    }
    await asVisitor(app, async (ctx) => {
      const node = await cms(app).nodeByModule("cms.backend.shop.orders");
      const products = await (await cms(app).nodeByModule("cms.backend.shop.products"))!.url();
      assert(node);
      const out = String(await plugin.node.render(node, { ctx, vars: { id: 1 } }));
      const link = (id: number, name: string) => `<a href="${backend.toUrl(products, { id })}">${name}</a>`;
      assertStringIncludes(out, link(10, "Cup"));
      assertStringIncludes(out, link(11, "Offline"));
      assertStringIncludes(out, "<td>Gone<div");
      assertStringIncludes(out, "Acme<br>Ann Lee<br>"); // the company once, and who it is for
      assert(out.split("icon=open_in_new").length === 2); // only the one that is online
    });
  });
});

test("the list filters by day, the first of 1970 included", async () => {
  await withShop(["cms.backend", "cms.backend.shop", "cms.backend.shop.orders"], async (app) => {
    for (const [id, ordered] of [[1, -86400], [2, 3600], [3, 90000]]) {
      await app.db.table("shop_order").insert({ id, status: "ordered", currency: "CHF", total: 100, ordered, bill: JSON.stringify({ name: `Buyer ${id}` }) });
    }
    const day = await Ctx.create(app, new Request("http://shop.test/?from=1970-01-01&to=1970-01-01"), { appUrl: "/" });
    await asVisitor(app, async (ctx) => {
      const node = await cms(app).nodeByModule("cms.backend.shop.orders");
      assert(node);
      const out = String(await plugin.node.render(node, { ctx }));
      assert(!out.includes("Buyer 1"));
      assertStringIncludes(out, "Buyer 2");
      assert(!out.includes("Buyer 3"));
    }, day);
  });
});

import { test } from "node:test";
import { cart } from "@qino/qino/cms.shop";
import { setTransport } from "@qino/qino/messaging.email";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { asVisitor, withShop } from "../../tests/app.ts";

import type { Product } from "@qino/qino/cms.shop";

type SentMail = {
  recipients: { address: string }[];
  subject: string;
  content: { html?: string; text?: string };
  attachments?: { filename: string }[];
};

const flush = () => new Promise((r) => setTimeout(r, 30));

test("cms.shop.mail: order sends escaped confirmation to customer, copy to receivers, and supports shop:mail attachments", async () => {
  await withShop(["messaging", "messaging.email", "cms.shop.mail"], async (app) => {
    await app.settings["messaging.email"].address("shop@example.test");
    await app.settings["cms.shop.mail"].receivers("ops@example.test, boss@example.test");
    const sent: SentMail[] = [];
    setTransport(app, { send: (m) => (sent.push(m as unknown as SentMail), Promise.resolve({ successful: true })) });

    app.on("shop:mail", (e) => {
      if (!e.copy) e.attachments.push({ name: "invoice.pdf", content: new Uint8Array([1, 2]), type: "application/pdf" });
    });

    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      await order.setParty("bill", { name: "Anna <script>x</script>", email: "anna@example.test", address: { addressCountry: "CH" } });
      await order.setParty("ship", { name: "Depot", address: { streetAddress: "Main 1", addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
    });
    await flush();

    assertEquals(sent.length, 3);
    const [customer, copy1, copy2] = sent;
    assertEquals(customer.recipients.map((r) => r.address), ["anna@example.test"]);
    assertEquals([copy1, copy2].flatMap((m) => m.recipients.map((r) => r.address)), ["ops@example.test", "boss@example.test"]);
    assertStringIncludes(copy1.subject, "(copy)");
    assertStringIncludes(customer.content.html ?? "", "Anna &lt;script&gt;x&lt;/script&gt;");
    assertEquals((customer.content.html ?? "").includes("<script>"), false);
    assertStringIncludes(customer.content.html ?? "", "Depot");
    assertEquals(customer.attachments?.map((a) => a.filename), ["invoice.pdf"]);
    assertEquals(copy1.attachments?.length ?? 0, 0);
  });
});

test("cms.shop.mail: toCustomer=false skips customer mail and still sends merchant copy", async () => {
  await withShop(["messaging", "messaging.email", "cms.shop.mail"], async (app) => {
    await app.settings["messaging.email"].address("shop@example.test");
    await app.settings["cms.shop.mail"].toCustomer(false);
    await app.settings["cms.shop.mail"].receivers("ops@example.test");
    const sent: SentMail[] = [];
    setTransport(app, { send: (m) => (sent.push(m as unknown as SentMail), Promise.resolve({ successful: true })) });

    await asVisitor(app, async (ctx) => {
      const order = (await cart(ctx))!;
      await order.add((await app.db.table("shop_product").get<Product>(10))!);
      await order.setParty("bill", { name: "Anna", email: "anna@example.test", address: { addressCountry: "CH" } });
      assertEquals((await order.place()).ok, true);
    });
    await flush();

    assertEquals(sent.length, 1);
    assertEquals(sent[0].recipients.map((r) => r.address), ["ops@example.test"]);
  });
});

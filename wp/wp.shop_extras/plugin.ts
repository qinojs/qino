import { Access, fs, s, unixTime } from "@qino/qino";
import { listen, refOf } from "@qino/qino/cms.shop";
import { print } from "@qino/qino/fin.invoice";
import { send } from "@qino/qino/messaging.email";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx, Row } from "@qino/qino";
import type { Order } from "@qino/qino/cms.shop";
import type { Attachment } from "@qino/qino/messaging";

export { dbSchema };

export const settingsSchema = {
  properties: {
    attachInvoicePdf: { type: "boolean", default: true, description: "Automatically attach the issued invoice PDF to shop order confirmation emails." },
    lowStockThreshold: { type: "integer", default: 5, minimum: 0, description: "Send an email alert to shop receivers when product stock drops to or below this number (0 disables)." },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const on = listen(app, signal);

  // 1. Auto-attach invoice PDF to shop order confirmation emails via shop:mail hook.
  app.on("shop:mail", async (e: { order: Order; attachments: Attachment[] }) => {
    if (!await app.settings["wp.shop_extras"].attachInvoicePdf) return;
    const inv = await app.db.row`SELECT id, file_id FROM invoice WHERE ref = ${refOf(Number(e.order.$id))} AND type = ${"invoice"} ORDER BY id DESC`;
    if (!inv) return;
    const pdf = inv.file_id ? await app.dbFiles.file(Number(inv.file_id)) : await print(app, Number(inv.id));
    e.attachments.push({ name: pdf.name, type: pdf.mime, content: fs.bytes(pdf.path) });
  }, { signal });

  // 2. Paid Memberships glue: grant/revoke usr_grp memberships when an order is paid or canceled.
  on("shop:status", async ({ order }: { order: Order }) => {
    const usrId = Number(order.usr_id);
    if (!usrId) return;
    const lines = await order.lines();
    for (const line of lines) {
      const productId = Number((line as unknown as Row).product_id);
      if (!productId) continue;
      const mappings = await app.db.query<Row>`SELECT grp_id FROM wp_product_group WHERE product_id = ${productId}`;
      for (const m of mappings) {
        const grpId = Number(m.grp_id);
        if (order.status === "paid") await app.db.table("usr_grp").ensure({ usr_id: usrId, grp_id: grpId });
        else if (order.status === "canceled") await app.db.table("usr_grp").delete({ usr_id: usrId, grp_id: grpId });
      }
    }
  });

  // 3. Low-stock admin email alerts on shop:ordered.
  on("shop:ordered", async ({ order }: { order: Order }) => {
    const threshold = Number(await app.settings["wp.shop_extras"].lowStockThreshold) || 0;
    if (threshold <= 0) return;
    const receivers = String(await app.settings["cms.shop.mail"]?.receivers ?? "").split(/[\s,;]+/).filter(Boolean);
    if (!receivers.length) return;

    const low: string[] = [];
    for (const line of await order.lines()) {
      const pid = Number((line as unknown as Row).product_id);
      if (!pid) continue;
      const prod = await app.db.row`SELECT stock FROM shop_product WHERE id = ${pid}`.catch(() => null);
      if (prod && prod.stock != null && Number(prod.stock) <= threshold) {
        low.push(`${line.name} (#${pid}): ${prod.stock} left`);
      }
    }
    if (low.length) {
      await send(app, { email: receivers }, {
        title: `Low stock alert (${low.length} product${low.length > 1 ? "s" : ""})`,
        format: "md",
        text: low.join("\n"),
      }).catch(() => {});
    }
  });
}

export const api: ApiTree = {
  reviews: {
    ":productId": {
      paramSchema: s.number(),
      get: {
        description: "List approved reviews and average rating for a product",
        access: Access.PUBLIC,
        execute: async ({ productId }: { productId: number }, ctx: Ctx) => {
          const rows = await ctx.app.db.query<Row>`SELECT * FROM wp_product_review WHERE product_id = ${productId} AND approved = ${true} ORDER BY id DESC`;
          const avg = rows.length ? rows.reduce((sum, r) => sum + Number(r.rating), 0) / rows.length : 0;
          return { count: rows.length, average: Math.round(avg * 10) / 10, reviews: rows };
        },
      },
      post: {
        description: "Submit a product review (moderated by default)",
        access: Access.PUBLIC,
        input: s.object({
          author_name: s.string(),
          rating: s.number(),
          comment: s.optional(s.string()),
        }),
        execute: async ({ productId, author_name, rating, comment }: { productId: number; author_name: string; rating: number; comment?: string }, ctx: Ctx) => {
          const cleanAuthor = author_name.trim().slice(0, 120);
          if (!cleanAuthor) throw new Error("Author name is required.");
          const id = await ctx.app.db.table("wp_product_review").insert({
            product_id: productId,
            usr_id: ctx.user?.id ?? 0,
            author_name: cleanAuthor,
            rating: Math.min(5, Math.max(1, Math.round(rating))),
            comment: (comment ?? "").trim().slice(0, 2000),
            approved: false,
            created: unixTime(),
          });
          return { id, approved: false };
        },
      },
    },
    approve: {
      ":id": {
        paramSchema: s.number(),
        post: {
          description: "Approve a pending product review",
          access: Access.SUPERUSER,
          execute: async ({ id }: { id: number }, ctx: Ctx) => {
            await ctx.app.db.table("wp_product_review").update(id, { approved: true });
            return { ok: true };
          },
        },
      },
    },
  },
  memberships: {
    post: {
      description: "Link a shop product to a user group for automatic paid membership access",
      access: Access.SUPERUSER,
      input: s.object({ product_id: s.number(), grp_id: s.number() }),
      execute: async ({ product_id, grp_id }: { product_id: number; grp_id: number }, ctx: Ctx) => {
        await ctx.app.db.table("wp_product_group").ensure({ product_id, grp_id });
        return { ok: true };
      },
    },
  },
};

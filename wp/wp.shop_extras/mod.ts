import { unixTime } from "@qino/qino";

import type { Ctx } from "@qino/qino";

/** Insert a review awaiting moderation (shared by REST API and frontend block). */
export function submitReview(ctx: Ctx, productId: number, { author, rating, comment = "" }: { author: string; rating: number; comment?: string }) {
  ctx.app.fire("suspicious", { ctx, reason: "review submitted" }).catch(() => {}); // open to anyone: many of them add up
  return ctx.app.db.table("wp_product_review").insert({
    product_id: productId,
    usr_id: ctx.user?.id ?? 0,
    author_name: author.trim().slice(0, 120),
    rating: Math.min(5, Math.max(1, Math.round(rating))),
    comment: comment.trim().slice(0, 2000),
    approved: false,
    created: unixTime(),
  });
}

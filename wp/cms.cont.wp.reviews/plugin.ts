import { html, sql, unixTime } from "@qino/qino";
import { cmsCtx } from "@qino/qino/cms";
import { jsonLd } from "@qino/qino/seo";
import { el } from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    productOnly: { type: "boolean", default: false, description: "Only show when viewing an individual product." },
  },
};

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in("cms.cont.wp.reviews");
  const [page, edit] = await Promise.all([node.page(), node.edit()]);
  const req = cmsCtx(ctx).requestedNode;
  const isProduct = req?.vs.module === "cms.cont.shop.product";
  if (node.settings.productOnly() && !isProduct && !edit) return html`<div></div>`;
  const target = isProduct ? req : page;
  let notice = "";

  if (vars.wp_review_submit && typeof vars.author_name === "string" && vars.author_name.trim()) {
    const rating = Math.min(5, Math.max(1, Math.round(Number(vars.rating) || 5)));
    await db.table("wp_product_review").insert({
      product_id: target.id,
      usr_id: ctx.user?.id ?? 0,
      author_name: vars.author_name.trim().slice(0, 120),
      rating,
      comment: String(vars.comment ?? "").trim().slice(0, 2000),
      approved: false,
      created: unixTime(),
    });
    notice = await t`Thank you! Your review is awaiting moderation.`;
  }
  const approve = edit && Number(vars.approve_review);
  if (approve && await db.one`SELECT 1 FROM wp_product_review WHERE id = ${approve} AND product_id = ${target.id}`) {
    await db.table("wp_product_review").update(approve, { approved: true });
  }
  if (edit && vars.delete_review) {
    await db.table("wp_product_review").deleteWhere({ id: Number(vars.delete_review), product_id: target.id });
  }

  const rows = await db.query`SELECT * FROM wp_product_review WHERE product_id = ${target.id} ${edit ? sql`` : sql`AND approved = ${true}`} ORDER BY id DESC`;

  const approved = rows.filter((r) => r.approved);
  const avg = approved.length ? (approved.reduce((s, r) => s + Number(r.rating), 0) / approved.length).toFixed(1) : "—";

  if (approved.length) {
    const title = (await target.showTitle()).plain() || target.vs.name || "Product";
    jsonLd(ctx, {
      "@type": "Product",
      name: title,
      aggregateRating: {
        "@type": "AggregateRating",
        ratingValue: Number(avg),
        reviewCount: approved.length,
        bestRating: 5,
        worstRating: 1,
      },
    });
  }

  const fields = node.cms.formFields(node);
  const items = rows.map((r) => html`<article class=wp-review-card>
    <header>
      <b>${r.author_name}</b>
      <span class=-stars aria-label="${r.rating} of 5 stars">${"★".repeat(Number(r.rating))}${"☆".repeat(5 - Number(r.rating))}</span>
      <small>${el.time(r.created, { narrow: true })}${!r.approved ? " · Pending" : ""}</small>
    </header>
    <p>${r.comment}</p>
    ${edit ? html`<form method=post class=-actions>${fields}
      ${!r.approved ? html`<button name=approve_review value="${r.id}">Approve</button>` : ""}
      <button name=delete_review value="${r.id}" class=u2-unstyle>Delete</button>
    </form>` : ""}
  </article>`);

  return html.async`<section class="wp-reviews u2-width">
    <h3>${t`Reviews`} <small>(${approved.length} · ${avg}/5)</small></h3>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=-list>${items}</div>
    <form method=post class=-form>${fields}
      <h4>${t`Write a review`}</h4>
      <div class=-grid>
        <label>${t`Name`} <input name=author_name required></label>
        <label>${t`Rating`} <select name=rating><option value=5>★★★★★ (5)</option><option value=4>★★★★☆ (4)</option><option value=3>★★★☆☆ (3)</option><option value=2>★★☆☆☆ (2)</option><option value=1>★☆☆☆☆ (1)</option></select></label>
      </div>
      <label>${t`Comment`} <textarea name=comment rows=3></textarea></label>
      <div><button name=wp_review_submit value=1>${t`Submit review`}</button></div>
    </form>
  </section>`;
}

export const cms = { node: { render, settingsSchema, css: ["pub/main.css"] } };

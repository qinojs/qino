import { html, unixTime } from "@qino/qino";
import { jsonLd } from "@qino/qino/seo";
import { el } from "@qino/qino/u2";

import type { Ctx, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  const page = await node.page();
  const edit = await node.edit();
  let notice = "";

  if (vars.wp_review_submit && typeof vars.author_name === "string" && vars.author_name.trim()) {
    const rating = Math.min(5, Math.max(1, Math.round(Number(vars.rating) || 5)));
    await db.table("wp_product_review").insert({
      product_id: page.id,
      usr_id: ctx.user?.id ?? 0,
      author_name: vars.author_name.trim().slice(0, 120),
      rating,
      comment: String(vars.comment ?? "").trim().slice(0, 2000),
      approved: false,
      created: unixTime(),
    });
    notice = "Thank you! Your review is awaiting moderation.";
  }
  const approve = edit && Number(vars.approve_review);
  if (approve && await db.one`SELECT 1 FROM wp_product_review WHERE id = ${approve} AND product_id = ${page.id}`) {
    await db.table("wp_product_review").update(approve, { approved: true });
  }
  if (edit && vars.delete_review) {
    await db.table("wp_product_review").deleteWhere({ id: Number(vars.delete_review), product_id: page.id });
  }

  const rows = edit
    ? await db.query<Row>`SELECT * FROM wp_product_review WHERE product_id = ${page.id} ORDER BY id DESC`
    : await db.query<Row>`SELECT * FROM wp_product_review WHERE product_id = ${page.id} AND approved = ${true} ORDER BY id DESC`;

  const approved = rows.filter((r) => Boolean(r.approved));
  const avgNum = approved.length ? approved.reduce((s, r) => s + Number(r.rating), 0) / approved.length : 0;
  const avg = approved.length ? avgNum.toFixed(1) : "—";

  if (approved.length) {
    const title = (await page.showTitle()).plain() || page.vs.name || "Product";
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

  const items = rows.map((r) => html`<article class=wp-review-card>
    <header>
      <b>${r.author_name}</b>
      <span class=-stars aria-label="${r.rating} of 5 stars">${"★".repeat(Number(r.rating))}${"☆".repeat(5 - Number(r.rating))}</span>
      <small>${el.time(r.created, { narrow: true })}${!r.approved ? " · Pending" : ""}</small>
    </header>
    <p>${r.comment}</p>
    ${edit ? html`<form method=post class=-actions>${node.cms.formFields(node)}
      ${!r.approved ? html`<button name=approve_review value="${r.id}">Approve</button>` : ""}
      <button name=delete_review value="${r.id}" class=u2-unstyle>Delete</button>
    </form>` : ""}
  </article>`);

  return html.async`<section class="wp-reviews u2-width">
    <h3>${t`Reviews`} <small>(${approved.length} · ${avg}/5)</small></h3>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=-list>${items}</div>
    <form method=post class=-form>${node.cms.formFields(node)}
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

export const cms = { node: { render, css: ["pub/main.css"] } };

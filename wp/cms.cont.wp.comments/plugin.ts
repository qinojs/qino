import { html, unixTime } from "@qino/qino";

import type { Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const MAX_DEPTH = 4;

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  const page = await node.page();
  const edit = await node.edit();
  let notice = "";

  if (vars.wp_comment_post && typeof vars.body === "string" && vars.body.trim()) {
    // Honeypot check
    if (!String(vars.website ?? "").trim()) {
      const set = node.app.settings["wp.comments"];
      const autoApprove = (ctx.user && await set.autoApproveLoggedIn) || !await set.requireModeration;
      const status = autoApprove ? "approved" : "pending";
      const authorName = String(vars.author_name ?? ctx.user?.username ?? "Guest").trim().slice(0, 120) || "Guest";
      await db.table("wp_comment").insert({
        page_id: page.id,
        parent_id: Math.max(0, Number(vars.parent_id) || 0),
        usr_id: ctx.user?.id ?? 0,
        author_name: authorName,
        author_email: String(vars.author_email ?? "").trim().slice(0, 200),
        body: vars.body.trim().slice(0, 4000),
        status,
        created: unixTime(),
      });
      notice = status === "approved" ? "Comment published." : "Comment submitted and awaiting moderation.";
    }
  }

  if (vars.wp_comment_delete && ctx.user) {
    const cid = Number(vars.wp_comment_delete);
    if (edit) await db.exec`DELETE FROM wp_comment WHERE id = ${cid}`;
    else await db.exec`DELETE FROM wp_comment WHERE id = ${cid} AND usr_id = ${ctx.user.id}`;
  }

  if (edit && vars.wp_comment_approve) {
    await db.exec`UPDATE wp_comment SET status = ${"approved"} WHERE id = ${Number(vars.wp_comment_approve)}`;
  }

  const rows = edit
    ? await db.query<Row>`SELECT * FROM wp_comment WHERE page_id = ${page.id} AND status IN (${"approved"}, ${"pending"}) ORDER BY created ASC, id ASC`
    : await db.query<Row>`SELECT * FROM wp_comment WHERE page_id = ${page.id} AND status = ${"approved"} ORDER BY created ASC, id ASC`;

  const byParent = new Map<number, Row[]>();
  for (const r of rows) {
    const pid = Number(r.parent_id) || 0;
    const list = byParent.get(pid) ?? [];
    list.push(r);
    byParent.set(pid, list);
  }

  const replyTo = Math.max(0, Number(ctx.req.query.wp_reply) || 0);

  const renderTree = (parentId: number, depth: number): HtmlString => {
    const list = byParent.get(parentId);
    if (!list?.length) return html``;
    return html`<ol class=wp-comment-list>${list.map((c) => {
      const id = Number(c.id);
      const date = c.created ? new Date(Number(c.created) * 1000).toLocaleDateString(ctx.lang || undefined) : "";
      const canDelete = edit || (ctx.user && Number(c.usr_id) === ctx.user.id);
      return html`<li id="comment-${id}">
        <article class=-comment>
          <header><b>${c.author_name}</b> <small>${date}</small>${c.status === "pending" ? html` <small>(Pending)</small>` : ""}</header>
          <p>${c.body}</p>
          <footer>
            ${depth < MAX_DEPTH ? html`<a href="?wp_reply=${id}#wp-comment-form">Reply</a>` : ""}
            ${edit && c.status === "pending" ? html`<form method=post style="display:inline">${node.cms.formFields(node)}<button name=wp_comment_approve value="${id}">Approve</button></form>` : ""}
            ${canDelete ? html`<form method=post style="display:inline">${node.cms.formFields(node)}<button name=wp_comment_delete value="${id}" class=u2-unstyle>Delete</button></form>` : ""}
          </footer>
        </article>
        ${depth < MAX_DEPTH ? renderTree(id, depth + 1) : ""}
      </li>`;
    })}</ol>`;
  };

  return html.async`<section class="wp-comments u2-width">
    <h3>${t`Comments`} (${rows.filter((r) => r.status === "approved").length})</h3>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    ${rows.length ? renderTree(0, 0) : html.async`<p><small>${t`No comments yet. Be the first to reply.`}</small></p>`}
    <form method=post id=wp-comment-form class=-form>${node.cms.formFields(node)}
      <input type=hidden name=parent_id value="${replyTo}">
      ${replyTo ? html`<p><small>Replying to #${replyTo} · <a href="?#wp-comment-form">Cancel</a></small></p>` : ""}
      <div style="display:none"><label>Website <input name=website tabindex=-1 autocomplete=off></label></div>
      <label>${t`Name`} <input name=author_name required value="${ctx.user?.username ?? ""}"></label>
      <label>${t`Email`} <input type=email name=author_email></label>
      <label>${t`Comment`} <textarea name=body rows=4 required></textarea></label>
      <button name=wp_comment_post value=1>${t`Post Comment`}</button>
    </form>
  </section>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
  },
};

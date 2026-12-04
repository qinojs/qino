import { html } from "@qino/qino";
import { el } from "@qino/qino/u2";

import { submitComment } from "../wp.comments/mod.ts";
import { publicAuthorName } from "../wp.workflow/mod.ts";

import type { Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const MAX_DEPTH = 4;

function initialsOf(name: unknown): string {
  return String(name ?? "G").trim().split(/\s+/).map((w) => w[0]?.toUpperCase() ?? "").join("").slice(0, 2) || "G";
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in("cms.cont.wp.comments");
  const page = await node.page();
  const edit = await node.edit();
  let notice = "";

  if (vars.wp_comment_post && typeof vars.body === "string" && vars.body.trim()) {
    // Honeypot check
    if (!String(vars.website ?? "").trim()) {
      const authorName = String(vars.author_name ?? (ctx.user ? publicAuthorName(ctx.user, "Guest") : "Guest")).trim() || "Guest";
      const { status } = await submitComment(node.app, ctx, {
        pageId: page.id,
        parentId: Number(vars.parent_id) || 0,
        authorName,
        authorEmail: String(vars.author_email ?? ""),
        body: vars.body,
      });
      notice = status === "approved"
        ? await t`Comment published.`
        : await t`Comment submitted and awaiting moderation.`;
    }
  }

  if (vars.wp_comment_delete && ctx.user) {
    const cid = Number(vars.wp_comment_delete);
    await db.table("wp_comment").deleteWhere(edit ? { id: cid, page_id: page.id } : { id: cid, page_id: page.id, usr_id: ctx.user.id });
  }

  const approve = edit && Number(vars.wp_comment_approve);
  if (approve && await db.one`SELECT 1 FROM wp_comment WHERE id = ${approve} AND page_id = ${page.id}`) {
    await db.table("wp_comment").update(approve, { status: "approved" });
  }

  const rows = edit
    ? await db.query<Row>`SELECT * FROM wp_comment WHERE page_id = ${page.id} AND status IN (${"approved"}, ${"pending"}) ORDER BY created ASC, id ASC`
    : await db.query<Row>`SELECT * FROM wp_comment WHERE page_id = ${page.id} AND status = ${"approved"} ORDER BY created ASC, id ASC`;

  const byId = new Map<number, Row>();
  const byParent = new Map<number, Row[]>();
  for (const r of rows) {
    byId.set(Number(r.id), r);
    const pid = Number(r.parent_id) || 0;
    const list = byParent.get(pid) ?? [];
    list.push(r);
    byParent.set(pid, list);
  }

  const replyTo = Math.max(0, Number(ctx.req.query.wp_reply) || 0);
  // Self-links keep the page's address (also ?cmspid=…), only wp_reply changes.
  const replyHref = (id: number) => {
    const url = ctx.req.url.toURL();
    id ? url.searchParams.set("wp_reply", String(id)) : url.searchParams.delete("wp_reply");
    return `${url.pathname}${url.search}#wp-comment-form`;
  };
  const replyTarget = replyTo ? byId.get(replyTo) : undefined;

  const renderTree = (parentId: number, depth: number): HtmlString => {
    const list = byParent.get(parentId);
    if (!list?.length) return html``;
    return html`<ol class=wp-comment-list>${list.map((c) => {
      const id = Number(c.id);
      const canDelete = edit || (ctx.user && Number(c.usr_id) === ctx.user.id);
      return html`<li id="comment-${id}">
        <article class=-comment>
          <header>
            <span class=wp-comment-avatar aria-hidden=true>${initialsOf(c.author_name)}</span>
            <b>${c.author_name}</b>
            <small>${el.time(c.created, { narrow: true })}</small>
            ${c.status === "pending" ? html`<small class=-pending>Pending</small>` : ""}
          </header>
          <p>${c.body}</p>
          <footer>
            ${depth < MAX_DEPTH ? html`<a href="${replyHref(id)}">Reply</a>` : ""}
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
      <h4>${replyTarget ? html.async`${t`Reply to`} ${replyTarget.author_name}` : t`Leave a comment`}</h4>
      <input type=hidden name=parent_id value="${replyTo}">
      ${replyTo ? html`<p style="margin:0"><small><a href="${replyHref(0)}">Cancel reply</a></small></p>` : ""}
      <div style="display:none"><label>Website <input name=website tabindex=-1 autocomplete=off></label></div>
      <div class=-row>
        <label>${t`Name`} <input name=author_name required value="${ctx.user ? publicAuthorName(ctx.user, "") : ""}"></label>
        <label>${t`Email`} <input type=email name=author_email placeholder="optional"></label>
      </div>
      <label>${t`Comment`} <textarea name=body rows=4 required placeholder="${t`Write your comment`}…"></textarea></label>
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

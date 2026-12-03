import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";
import { el } from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Comments", de: "Kommentare" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  let notice = "";

  if (vars.set_status && vars.comment_id) {
    const status = String(vars.set_status);
    if (["approved", "pending", "spam", "trash"].includes(status)) {
      await db.exec`UPDATE wp_comment SET status = ${status} WHERE id = ${Number(vars.comment_id)}`;
    }
  }
  if (vars.delete_comment) {
    await db.exec`DELETE FROM wp_comment WHERE id = ${Number(vars.delete_comment)}`;
  }
  if (vars.reply_to && typeof vars.reply_body === "string" && vars.reply_body.trim()) {
    const parentId = Number(vars.reply_to);
    const parent = await db.row`SELECT id, page_id, status FROM wp_comment WHERE id = ${parentId}`;
    if (parent) {
      if (parent.status === "pending") {
        await db.exec`UPDATE wp_comment SET status = ${"approved"} WHERE id = ${parentId}`;
      }
      await db.table("wp_comment").insert({
        page_id: Number(parent.page_id),
        parent_id: parentId,
        usr_id: ctx.user?.id ?? 0,
        author_name: ctx.user?.username || "Editor",
        author_email: "",
        body: vars.reply_body.trim(),
        status: "approved",
        created: unixTime(),
      });
      notice = `Posted reply to comment #${parentId}.`;
    }
  }

  const filter = String(ctx.req.query.status ?? "all");
  const rows = filter === "all"
    ? await db.query<Row>`SELECT * FROM wp_comment ORDER BY created DESC, id DESC LIMIT 100`
    : await db.query<Row>`SELECT * FROM wp_comment WHERE status = ${filter} ORDER BY created DESC, id DESC LIMIT 100`;

  const counts = await db.query<Row>`SELECT status, COUNT(*) AS n FROM wp_comment GROUP BY status`;
  const countOf = (st: string) => Number(counts.find((c) => c.status === st)?.n ?? 0);
  const totalAll = counts.reduce((s, c) => s + Number(c.n), 0);

  // Resolve real page titles & URLs instead of showing raw "Page #12"
  const cm = cmsOf(node.app);
  const pageInfo = new Map<number, { title: string; url: string }>();
  for (const pid of new Set(rows.map((r) => Number(r.page_id)).filter((id) => id > 0))) {
    const p = await cm.node(pid);
    if (p.exists()) {
      const [titleObj, url] = await Promise.all([p.showTitle(), p.url()]);
      pageInfo.set(pid, { title: String(titleObj.plain() || p.vs.name || `#${pid}`), url });
    }
  }

  const tabs = ([
    ["all", "All", totalAll],
    ["pending", "Pending", countOf("pending")],
    ["approved", "Approved", countOf("approved")],
    ["spam", "Spam", countOf("spam")],
    ["trash", "Trash", countOf("trash")],
  ] as const).map(([st, label, n]) =>
    html`<a href="?status=${st}" class="${filter === st ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const trs = rows.map((c) => {
    const info = pageInfo.get(Number(c.page_id));
    return html.async`<tr>
      <td><b>${c.author_name}</b><br><small>${c.author_email || "—"}</small>
      <td>
        <div>${c.body}</div>
        ${Number(c.parent_id) ? html`<small style="opacity:.7">In reply to #${c.parent_id}</small>` : ""}
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
          <input type=hidden name=comment_id value="${c.id}">
          ${c.status !== "approved" ? html`<button class=u2-unstyle name=set_status value=approved>Approve</button>` : ""}
          ${c.status !== "pending" ? html`<button class=u2-unstyle name=set_status value=pending>Unapprove</button>` : ""}
          ${c.status !== "spam" ? html`<button class=u2-unstyle name=set_status value=spam>Spam</button>` : ""}
          ${c.status !== "trash" ? html`<button class="u2-unstyle -danger" name=set_status value=trash>Trash</button>` : html`<button class="u2-unstyle -danger" name=delete_comment value="${c.id}">Delete permanently</button>`}
        </form>
        <details style="margin-top:.3rem;font-size:.825rem">
          <summary style="cursor:pointer;opacity:.75">${t`Reply`}</summary>
          <form method=post class=wp-form style="padding:.4rem 0 .2rem">${node.cms.formFields(node)}
            <textarea name=reply_body rows=2 required placeholder="${t`Write a reply`}…"></textarea>
            <div class=wp-form-actions>
              <button name=reply_to value="${c.id}">${c.status === "pending" ? t`Approve & Reply` : t`Send Reply`}</button>
            </div>
          </form>
        </details>
      <td>${info ? html`<a href="${info.url}" target=_blank>${info.title}</a>` : html`Page #${c.page_id}`}<br><small>${el.time(c.created, { narrow: true })}</small>
      <td><span class="wp-pill -${c.status === "approved" ? "published" : c.status}">${c.status}</span>
    </tr>`;
  });

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`Comments Moderation`}</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar><nav class=wp-tabs>${tabs}</nav></div>
    <table class=u2-table>
      <thead><tr><th>${t`Author`}<th>${t`Comment`}<th>${t`In Response To`}<th>${t`Status`}</tr></thead>
      <tbody>${trs}</tbody>
    </table>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [pending, approved] = await Promise.all([
    app.db.one`SELECT count(*) FROM wp_comment WHERE status = ${"pending"}`,
    app.db.one`SELECT count(*) FROM wp_comment WHERE status = ${"approved"}`,
  ]);
  return html.async`<div class=-body><b>${Number(pending)}</b> ${app.t`pending`}, <b>${Number(approved)}</b> ${app.t`approved`}</div>`;
}

export const cms = { node: { render } };

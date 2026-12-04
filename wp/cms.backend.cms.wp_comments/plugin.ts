import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";
import { el } from "@qino/qino/u2";

import { publicAuthorName } from "../wp.workflow/mod.ts";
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
  const { db } = node.app;
  const t = node.app.t.in(name);
  let notice = "";

  if (vars.bulk_apply && typeof vars.bulk_action === "string" && ["approved", "pending", "spam", "trash"].includes(vars.bulk_action)) {
    const rawIds = Array.isArray(vars.cids) ? vars.cids : vars.cids ? [vars.cids] : [];
    const ids = rawIds.map(Number).filter((n) => n > 0);
    for (const id of ids) {
      await db.table("wp_comment").update(id, { status: vars.bulk_action });
    }
    if (ids.length) notice = `Updated ${ids.length} comment(s) to "${vars.bulk_action}".`;
  }
  if (vars.set_status && vars.comment_id) {
    const status = String(vars.set_status);
    if (["approved", "pending", "spam", "trash"].includes(status)) {
      await db.table("wp_comment").update(Number(vars.comment_id), { status });
    }
  }
  if (vars.delete_comment) {
    await db.table("wp_comment").delete(Number(vars.delete_comment));
  }
  if (vars.empty_bucket === "spam" || vars.empty_bucket === "trash") {
    await db.table("wp_comment").deleteWhere({ status: vars.empty_bucket });
    notice = `Emptied ${vars.empty_bucket}.`;
  }
  if (vars.reply_to && typeof vars.reply_body === "string" && vars.reply_body.trim()) {
    const parentId = Number(vars.reply_to);
    const parent = await db.row`SELECT id, page_id, status FROM wp_comment WHERE id = ${parentId}`;
    if (parent) {
      if (parent.status === "pending") {
        await db.table("wp_comment").update(parentId, { status: "approved" });
      }
      await db.table("wp_comment").insert({
        page_id: Number(parent.page_id),
        parent_id: parentId,
        usr_id: ctx.user?.id ?? 0,
        author_name: publicAuthorName(ctx.user, "Editor"),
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

  // Resolve real page titles & URLs in parallel instead of showing raw "Page #12"
  const cm = cmsOf(node.app);
  const pageIds = [...new Set(rows.map((r) => Number(r.page_id)).filter((id) => id > 0))];
  const resolvedPages = await Promise.all(pageIds.map(async (pid) => {
    const p = await cm.node(pid);
    if (!p.exists()) return null;
    const [titleObj, url] = await Promise.all([p.showTitle(), p.url()]);
    return [pid, { title: String(titleObj.plain() || p.vs.name || `#${pid}`), url }] as const;
  }));
  const pageInfo = new Map(resolvedPages.filter((x): x is NonNullable<typeof x> => Boolean(x)));

  const url = await (await node.page()).url();
  const tabs = ([
    ["all", t`All`, totalAll],
    ["pending", t`Pending`, countOf("pending")],
    ["approved", t`Approved`, countOf("approved")],
    ["spam", t`Spam`, countOf("spam")],
    ["trash", t`Trash`, countOf("trash")],
  ] as const).map(([st, label, n]) =>
    html.async`<a href="${backend.toUrl(url, { status: st })}" class="${filter === st ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  const dialogs: ReturnType<typeof html.async>[] = [];
  const trs = rows.map((c) => {
    const info = pageInfo.get(Number(c.page_id));
    const dlgId = `wp-reply-${c.id}`;
    dialogs.push(html.async`<dialog id="${dlgId}" closedby=any aria-labelledby="${dlgId}-t" style="width:min(36rem, 92vw)">
      <header>
        <strong id="${dlgId}-t">${t`Reply to`} ${c.author_name}</strong>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </header>
      <div>
        <blockquote style="margin:0 0 .85rem;padding:.5rem .75rem;border-inline-start:.2rem solid var(--color,currentColor);background:var(--gray-lighter,color-mix(in srgb,currentColor 6%,transparent));border-radius:0 var(--radius,.25rem) var(--radius,.25rem) 0">
          ${c.body}
        </blockquote>
        <form id="${dlgId}-f" method=post class=wp-form>${node.cms.formFields(node)}
          <label>${t`Your Reply`} <textarea name=reply_body rows=4 required autofocus placeholder="${t`Write a reply`}…"></textarea></label>
        </form>
      </div>
      <footer style="justify-content:flex-end">
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}">${t`Cancel`}</button>
        <button form="${dlgId}-f" name=reply_to value="${c.id}">${c.status === "pending" ? t`Approve & Reply` : t`Send Reply`}</button>
      </footer>
    </dialog>`);

    return html.async`<tr>
      <td class=wp-check-col><input type=checkbox name=cids value="${c.id}" form=wp-comment-bulk aria-label="Select comment #${c.id}">
      <td><b>${c.author_name}</b><br><small>${c.author_email || "—"}</small>
      <td>
        <div>${c.body}</div>
        ${Number(c.parent_id) ? html`<small style="opacity:.7">In reply to #${c.parent_id}</small>` : ""}
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
          <input type=hidden name=comment_id value="${c.id}">
          ${c.status !== "approved" ? html.async`<button class=u2-unstyle name=set_status value=approved>${t`Approve`}</button>` : ""}
          ${c.status !== "pending" ? html.async`<button class=u2-unstyle name=set_status value=pending>${t`Unapprove`}</button>` : ""}
          <button type=button class=u2-unstyle command=show-modal commandfor="${dlgId}">${t`Reply`}</button>
          ${c.status !== "spam" ? html.async`<button class=u2-unstyle name=set_status value=spam>${t`Spam`}</button>` : ""}
          ${c.status !== "trash" ? html.async`<button class="u2-unstyle -danger" name=set_status value=trash>${t`Trash`}</button>` : html.async`<button class="u2-unstyle -danger" name=delete_comment value="${c.id}">${t`Delete permanently`}</button>`}
        </form>
      <td>${info ? html`<a href="${info.url}" target=_blank>${info.title}</a>` : html`Page #${c.page_id}`}<br><small>${el.time(c.created, { narrow: true })}</small>
      <td><small class=u2-badge style="--color:var(--${c.status === "approved" ? "green" : c.status === "pending" ? "orange" : "red"})">${c.status}</small>
    </tr>`;
  });

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`Comments Moderation`}</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar>
      <nav class=wp-tabs>${tabs}</nav>
      <form id=wp-comment-bulk method=post class=u2-flex style="--u2-Gap:.4rem; align-items:center">${node.cms.formFields(node)}
        <select name=bulk_action aria-label="${t`Bulk actions`}">
          <option value="">${t`Bulk actions`}</option>
          <option value=approved>${t`Approve`}</option>
          <option value=pending>${t`Unapprove`}</option>
          <option value=spam>${t`Mark as Spam`}</option>
          <option value=trash>${t`Move to Trash`}</option>
        </select>
        <button name=bulk_apply value=1>${t`Apply`}</button>
        ${(filter === "spam" || filter === "trash") && countOf(filter) > 0
          ? html.async`<button name=empty_bucket value="${filter}" class=-danger>${filter === "spam" ? t`Empty Spam` : t`Empty Trash`}</button>`
          : ""}
      </form>
    </div>
    <table class=u2-table>
      <thead><tr>
        <th class=wp-check-col><input type=checkbox aria-label="${t`Select all`}" data-select-all=wp-comment-bulk>
        <th>${t`Author`}<th>${t`Comment`}<th>${t`In Response To`}<th>${t`Status`}
      </tr></thead>
      <tbody>${trs}</tbody>
    </table>
    ${dialogs}
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [pending, approved] = await Promise.all([
    app.db.one`SELECT count(*) FROM wp_comment WHERE status = ${"pending"}`,
    app.db.one`SELECT count(*) FROM wp_comment WHERE status = ${"approved"}`,
  ]);
  return html.async`<div class=-body><b>${Number(pending)}</b> ${app.t`pending`}, <b>${Number(approved)}</b> ${app.t`approved`}</div>`;
}

export const cms = { node: { render, js: ["pub/main.js"] } };

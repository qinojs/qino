import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cms as cmsOf } from "@qino/qino/cms";

import { assignTerm, ensureTerm, termsOfPage } from "../wp.taxonomy/mod.ts";
import { sitePages } from "../wp.workflow/mod.ts";
import { createPreviewToken } from "../wp.workflow/plugin.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Posts & Pages", de: "Beiträge & Seiten" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function upsertMeta(app: App, pageId: number, patch: { status?: string; sticky?: boolean; authorId?: number }) {
  const now = unixTime();
  const row = await app.db.row`SELECT author_id, status, sticky FROM wp_page_meta WHERE page_id = ${pageId}`;
  const authorId = patch.authorId ?? Number(row?.author_id ?? 0);
  const status = patch.status ?? String(row?.status ?? "approved");
  const sticky = patch.sticky ?? Boolean(row?.sticky);
  if (row) {
    await app.db.exec`UPDATE wp_page_meta SET author_id = ${authorId}, status = ${status}, sticky = ${sticky}, updated_at = ${now} WHERE page_id = ${pageId}`;
  } else {
    await app.db.exec`INSERT INTO wp_page_meta (page_id, author_id, status, sticky, updated_at) VALUES (${pageId}, ${authorId}, ${status}, ${sticky}, ${now})`;
  }
}

function toDatetimeLocal(ts: unknown): string {
  const n = Number(ts);
  if (!n) return "";
  const d = new Date(n * 1000);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  const cm = cmsOf(node.app);
  let notice = "";

  // Quick Draft / Quick Publish
  if (vars.quick_save && typeof vars.title === "string" && vars.title.trim()) {
    const publish = vars.quick_mode === "publish";
    const parentId = Number(vars.parent_id) || 1;
    const parent = await cm.node(parentId);
    const created = await parent.createChild({
      access: publish ? 1 : 0,
      visible: publish,
      searchable: publish,
      online_start: unixTime(),
    });
    await created.title(ctx.lang, vars.title.trim());
    await upsertMeta(node.app, created.id, { authorId: ctx.user?.id ?? 0, status: "approved", sticky: false });
    const body = String(vars.body ?? "").trim();
    if (body) {
      const flex = await created.cont("main", "cms.cont.flexible");
      const textBlock = await flex.createCont({ module: "cms.cont.text" });
      await (await textBlock.text("main")).lang(ctx.lang).set(`<p>${body}</p>`);
    }
    const cat = String(vars.category ?? "").trim();
    if (cat) {
      const tid = await ensureTerm(node.app, "category", cat);
      await assignTerm(node.app, created.id, tid);
    }
    notice = publish ? `Published #${created.id}.` : `Saved draft #${created.id}.`;
  }

  // Bulk Actions
  if (vars.bulk_apply && typeof vars.bulk_action === "string" && vars.bulk_action) {
    const rawIds = Array.isArray(vars.ids) ? vars.ids : vars.ids ? [vars.ids] : [];
    const ids = rawIds.map(Number).filter((n) => n > 0);
    const action = vars.bulk_action;
    for (const pid of ids) {
      const target = await cm.node(pid);
      if (!target.exists()) continue;
      if (action === "publish") {
        await target.set("access", 1);
        await target.set("searchable", true);
        await upsertMeta(node.app, pid, { status: "approved" });
      } else if (action === "draft") {
        await target.set("access", 0);
        await target.set("searchable", false);
        await upsertMeta(node.app, pid, { status: "approved" });
      } else if (action === "pending") {
        await upsertMeta(node.app, pid, { status: "pending_review" });
      } else if (action === "pin") {
        await upsertMeta(node.app, pid, { sticky: true });
      } else if (action === "unpin") {
        await upsertMeta(node.app, pid, { sticky: false });
      }
    }
    if (ids.length) notice = `Applied "${action}" to ${ids.length} item(s).`;
  }

  // Inline Quick Edit
  if (vars.quick_edit) {
    const pid = Number(vars.quick_edit);
    const target = await cm.node(pid);
    if (target.exists()) {
      const newTitle = String(vars.qe_title ?? "").trim();
      if (newTitle) await target.title(ctx.lang, newTitle);
      const st = String(vars.qe_status ?? "published");
      if (st === "published") {
        await target.set("access", 1);
        await target.set("searchable", true);
        await upsertMeta(node.app, pid, {
          status: "approved",
          sticky: Boolean(vars.qe_sticky),
          authorId: Number(vars.qe_author ?? 0),
        });
      } else if (st === "draft") {
        await target.set("access", 0);
        await target.set("searchable", false);
        await upsertMeta(node.app, pid, {
          status: "approved",
          sticky: Boolean(vars.qe_sticky),
          authorId: Number(vars.qe_author ?? 0),
        });
      } else if (st === "pending") {
        await upsertMeta(node.app, pid, {
          status: "pending_review",
          sticky: Boolean(vars.qe_sticky),
          authorId: Number(vars.qe_author ?? 0),
        });
      }
      const sched = String(vars.qe_online_start ?? "").trim();
      if (sched) {
        const ts = Math.floor(new Date(sched).getTime() / 1000);
        if (!Number.isNaN(ts)) await target.set("online_start", ts);
      }
      notice = `Updated #${pid}.`;
    }
  }

  if (vars.publish_id) {
    const pid = Number(vars.publish_id);
    const target = await cm.node(pid);
    await target.set("access", 1);
    await target.set("searchable", true);
    await upsertMeta(node.app, pid, { status: "approved" });
    notice = `Published page #${pid}.`;
  }
  if (vars.pending_id) {
    const pid = Number(vars.pending_id);
    await upsertMeta(node.app, pid, { status: "pending_review", authorId: ctx.user?.id ?? 0 });
    notice = `Marked #${pid} as Pending Review.`;
  }
  if (vars.toggle_sticky) {
    const pid = Number(vars.toggle_sticky);
    const row = await db.row`SELECT sticky FROM wp_page_meta WHERE page_id = ${pid}`;
    await upsertMeta(node.app, pid, { sticky: !row?.sticky, authorId: ctx.user?.id ?? 0 });
  }
  if (vars.preview_id) {
    const pid = Number(vars.preview_id);
    const target = await cm.node(pid);
    const { token } = await createPreviewToken(node.app, pid, { usrId: ctx.user?.id ?? 0 });
    notice = `Preview URL: ${await target.url()}?wp_preview=${token}`;
  }

  const metas = new Map<number, Row>();
  for (const r of await db.query<Row>`SELECT * FROM wp_page_meta`) metas.set(Number(r.page_id), r);
  const userRows = await db.query<Row>`SELECT id, username FROM usr ORDER BY username`;
  const users = new Map<number, string>();
  for (const u of userRows) users.set(Number(u.id), String(u.username));

  const filter = String(ctx.req.query.status ?? "all");
  const search = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const allPages = await sitePages(node.app, 150);

  const counts = { all: 0, published: 0, draft: 0, pending: 0, sticky: 0 };
  const items = [];
  for (const p of allPages) {
    const meta = metas.get(p.id);
    const isPublic = await p.isPublic();
    const sticky = Boolean(meta?.sticky);
    const status = meta?.status === "pending_review" ? "pending" : isPublic ? "published" : "draft";
    counts.all++;
    counts[status]++;
    if (sticky) counts.sticky++;

    if (filter === "published" && status !== "published") continue;
    if (filter === "draft" && status !== "draft") continue;
    if (filter === "pending" && status !== "pending") continue;
    if (filter === "sticky" && !sticky) continue;

    const [titleObj, url, terms] = await Promise.all([p.showTitle(), p.url(), termsOfPage(node.app, p.id)]);
    const title = String(titleObj.plain() || p.vs.name || `#${p.id}`);
    if (search && !title.toLowerCase().includes(search)) continue;

    const authorId = Number(meta?.author_id ?? 0);
    const author = users.get(authorId) ?? "—";
    const statusLabel = status === "published" ? "Published" : status === "pending" ? "Pending Review" : "Draft";
    const onlineStartVal = toDatetimeLocal(p.vs.online_start);

    items.push(html.async`<tr>
      <td style="width:1.75rem"><input type=checkbox name=ids value="${p.id}" form=wp-bulk-form aria-label="Select ${title}">
      <td>
        ${sticky ? html`<span class="wp-pill -pinned">Pinned</span> ` : ""}<b><a href="${url}?cms_editmode=1">${title}</a></b>
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
          <a href="${url}?cms_editmode=1">Edit</a>
          <a href="${url}" target=_blank>View</a>
          ${status !== "published" ? html`<button class=u2-unstyle name=publish_id value="${p.id}">Publish</button>` : ""}
          <button class=u2-unstyle name=toggle_sticky value="${p.id}">${sticky ? "Unpin" : "Pin"}</button>
          <button class=u2-unstyle name=preview_id value="${p.id}">Preview Link</button>
        </form>
        <details style="margin-top:.3rem;font-size:.825rem">
          <summary style="cursor:pointer;opacity:.75">${t`Quick Edit`}</summary>
          <form method=post class=wp-form style="padding:.5rem 0 .25rem">${node.cms.formFields(node)}
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.5rem">
              <label>${t`Title`} <input name=qe_title value="${title}" required></label>
              <label>${t`Status`}
                <select name=qe_status>
                  <option value=published${status === "published" ? " selected" : ""}>Published</option>
                  <option value=draft${status === "draft" ? " selected" : ""}>Draft</option>
                  <option value=pending${status === "pending" ? " selected" : ""}>Pending Review</option>
                </select>
              </label>
              <label>${t`Author`}
                <select name=qe_author>
                  <option value="0">—</option>
                  ${userRows.map((u) => html`<option value="${u.id}"${Number(u.id) === authorId ? " selected" : ""}>${u.username}</option>`)}
                </select>
              </label>
              <label>${t`Publish date`} <input type=datetime-local name=qe_online_start value="${onlineStartVal}"></label>
            </div>
            <div class=wp-form-actions style="margin-top:.4rem">
              <label style="display:inline-flex;align-items:center;gap:.35rem;margin-inline-end:auto"><input type=checkbox name=qe_sticky value=1${sticky ? " checked" : ""}> ${t`Pin to top`}</label>
              <button name=quick_edit value="${p.id}">${t`Update`}</button>
            </div>
          </form>
        </details>
      <td>${author}
      <td>${terms.map((tm) => html`<span class=wp-pill>${tm.name}</span> `)}
      <td><span class="wp-pill -${status}">${statusLabel}</span>
    </tr>`);
  }

  const tabs = ([
    ["all", "All", counts.all],
    ["published", "Published", counts.published],
    ["draft", "Draft", counts.draft],
    ["pending", "Pending", counts.pending],
    ["sticky", "Pinned", counts.sticky],
  ] as const).map(([key, label, n]) =>
    html`<a href="?status=${key}${search ? `&q=${encodeURIComponent(search)}` : ""}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  return html.async`<div class=wp-split>
    <div class="u2-card -main">
      <div class=-head>${t`All Posts & Pages`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <div class=wp-toolbar>
        <nav class=wp-tabs>${tabs}</nav>
        <form method=get>
          <input type=hidden name=status value="${filter}">
          <input type=search name=q value="${ctx.req.query.q ?? ""}" placeholder="${t`Search posts & pages`}…">
          <button>${t`Search`}</button>
        </form>
      </div>
      <form id=wp-bulk-form method=post class=wp-toolbar style="padding-top:0">${node.cms.formFields(node)}
        <div style="display:flex;gap:.4rem;align-items:center">
          <select name=bulk_action aria-label="${t`Bulk actions`}">
            <option value="">${t`Bulk actions`}</option>
            <option value=publish>${t`Publish`}</option>
            <option value=draft>${t`Move to Draft`}</option>
            <option value=pending>${t`Mark Pending Review`}</option>
            <option value=pin>${t`Pin to top`}</option>
            <option value=unpin>${t`Unpin`}</option>
          </select>
          <button name=bulk_apply value=1>${t`Apply`}</button>
        </div>
      </form>
      <table class=u2-table>
        <thead><tr>
          <th style="width:1.75rem"><input type=checkbox aria-label="Select all" onclick="document.querySelectorAll('input[form=wp-bulk-form]').forEach(c=>c.checked=this.checked)">
          <th>${t`Title`}<th>${t`Author`}<th>${t`Categories & Tags`}<th>${t`Status`}
        </tr></thead>
        <tbody>${items}</tbody>
      </table>
    </div>

    <div class="u2-card -side">
      <div class=-head>${t`Quick Draft`}</div>
      <form method=post class=wp-form>${node.cms.formFields(node)}
        <label>${t`Title`} <input name=title required placeholder="What's on your mind?"></label>
        <label>${t`Category`} <input name=category placeholder="News"></label>
        <label>${t`Content`} <textarea name=body rows=5 placeholder="Write a quick note…"></textarea></label>
        <input type=hidden name=quick_mode value=draft>
        <div class=wp-form-actions>
          <button name=quick_save value=1 onclick="this.form.quick_mode.value='draft'">${t`Save Draft`}</button>
          <button name=quick_save value=1 onclick="this.form.quick_mode.value='publish'">${t`Publish`}</button>
        </div>
      </form>
    </div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [total, pending] = await Promise.all([
    app.db.one`SELECT count(*) FROM page WHERE type = ${"p"}`,
    app.db.one`SELECT count(*) FROM wp_page_meta WHERE status = ${"pending_review"}`,
  ]);
  return html.async`<div class=-body><b>${Number(total)}</b> ${app.t`pages`}, <b>${Number(pending)}</b> ${app.t`in review`}</div>`;
}

export const cms = { node: { render } };

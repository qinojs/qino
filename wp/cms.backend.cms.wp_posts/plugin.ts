import { AccessError, hee, html, sql, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { setPagePassword } from "../wp.password/mod.ts";
import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";
import { createPreviewToken, pagerFor, renderDialog, renderTabs, upsertPageMeta as upsertMeta } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Posts & Pages", de: "Beiträge & Seiten" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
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
  const app = node.app, { db } = app, t = app.t.in(name), cm = node.cms;
  let notice = "";
  const editable = async (id: unknown) => {
    const target = await cm.node(Number(id));
    return target.exists() && await target.access() >= 2 ? target : undefined;
  };

  // Quick Draft / Quick Publish
  if (vars.quick_save && typeof vars.title === "string" && vars.title.trim()) {
    const publish = vars.quick_save === "publish";
    const parentId = Number(vars.parent_id) || 1;
    const parent = await editable(parentId);
    if (!parent) throw new AccessError();
    const created = await parent.createChild({
      access: publish ? 1 : 0,
      visible: publish,
      searchable: publish,
      online_start: unixTime(),
    });
    await created.title(ctx.lang, vars.title.trim());
    await upsertMeta(app, created.id, { authorId: ctx.user?.id ?? 0, status: "approved", sticky: false });
    const body = String(vars.body ?? "").trim();
    if (body) {
      const flex = await created.cont("main", "cms.cont.flexible");
      const textBlock = await flex.createCont({ module: "cms.cont.text" });
      await textBlock.text("main", ctx.lang, `<p>${hee(body)}</p>`);
    }
    const cat = String(vars.category ?? "").trim();
    if (cat) {
      const tid = await ensureTerm(app, "category", cat);
      await assignTerm(app, created.id, tid);
    }
    notice = publish ? await t`Published #${created.id}.` : await t`Saved draft #${created.id}.`;
  }

  // Bulk Actions
  if (vars.bulk_apply && typeof vars.bulk_action === "string" && vars.bulk_action) {
    const ids = [vars.ids ?? []].flat().map(Number).filter((n) => n > 0);
    const action = vars.bulk_action;
    for (const pid of ids) {
      const target = await editable(pid);
      if (!target) continue;
      if (action === "publish" || action === "draft") {
        const publish = action === "publish";
        await target.set({ access: publish ? 1 : 0, searchable: publish });
        await upsertMeta(app, pid, { status: "approved" });
      } else if (action === "pending") {
        await upsertMeta(app, pid, { status: "pending_review" });
      } else if (action === "pin" || action === "unpin") {
        await upsertMeta(app, pid, { sticky: action === "pin" });
      }
    }
    if (ids.length) notice = await t`Applied "${action}" to ${ids.length} item(s).`;
  }

  // Inline Quick Edit
  if (vars.quick_edit) {
    const pid = Number(vars.quick_edit);
    const target = await editable(pid);
    if (target) {
      const newTitle = String(vars.qe_title ?? "").trim();
      if (newTitle) await target.title(ctx.lang, newTitle);
      const st = String(vars.qe_status ?? "published");
      if (st === "published" || st === "draft") {
        await target.set({ access: st === "published" ? 1 : 0, searchable: st === "published" });
      }
      if (st === "published" || st === "draft" || st === "pending") {
        await upsertMeta(app, pid, {
          status: st === "pending" ? "pending_review" : "approved",
          sticky: !!vars.qe_sticky,
          authorId: Number(vars.qe_author ?? 0),
        });
      }
      const sched = String(vars.qe_online_start ?? "").trim();
      if (sched) {
        const ts = Math.floor(Date.parse(sched) / 1000);
        if (!Number.isNaN(ts)) await target.set("online_start", ts);
      }
      if (vars.qe_remove_password) {
        await setPagePassword(app, pid, "");
      } else if (typeof vars.qe_password === "string" && vars.qe_password.trim()) {
        await setPagePassword(app, pid, vars.qe_password.trim(), String(vars.qe_password_hint ?? "").trim());
      }
      notice = await t`Updated #${pid}.`;
    }
  }

  const publish = vars.publish_id ? await editable(vars.publish_id) : undefined;
  if (publish) {
    const pid = publish.id;
    await publish.set({ access: 1, searchable: true });
    await upsertMeta(app, pid, { status: "approved" });
    notice = await t`Published page #${pid}.`;
  }
  if (vars.pending_id && await editable(vars.pending_id)) {
    const pid = Number(vars.pending_id);
    await upsertMeta(app, pid, { status: "pending_review" });
    notice = await t`Marked #${pid} as Pending Review.`;
  }
  if (vars.toggle_sticky && await editable(vars.toggle_sticky)) {
    const pid = Number(vars.toggle_sticky);
    const sticky = await db.one`SELECT sticky FROM wp_page_meta WHERE page_id = ${pid}`;
    await upsertMeta(app, pid, { sticky: !sticky });
  }
  const preview = vars.preview_id ? await editable(vars.preview_id) : undefined;
  if (preview) {
    const { token } = await createPreviewToken(app, preview.id, { usrId: ctx.user?.id ?? 0 });
    notice = await t`Preview URL: ${backend.toUrl(await preview.url(), { wp_preview: token })}`;
  }
  if (vars.duplicate_id) {
    const pid = Number(vars.duplicate_id);
    const src = await editable(pid);
    if (src) {
      const parent = (await src.parent()) ?? await cm.node(1);
      const copy = await parent.createChild({ access: 0, visible: false, searchable: false, online_start: unixTime() });
      const origTitle = (await src.showTitle(ctx.lang)).plain() || String(src.vs.name || `#${pid}`);
      await copy.title(ctx.lang, `${origTitle} (Copy)`);
      await upsertMeta(app, copy.id, { authorId: ctx.user?.id ?? 0, status: "approved", sticky: false });
      const srcMain = await src.cont("main").catch(() => undefined);
      if (srcMain?.exists()) {
        const copyFlex = await copy.cont("main", "cms.cont.flexible");
        for (const child of (await srcMain.children()).values()) {
          if (child.vs.module === "cms.cont.text") {
            const val = await (await child.text("main", ctx.lang)).get();
            const dupText = await copyFlex.createCont({ module: "cms.cont.text" });
            await dupText.text("main", ctx.lang, val);
          }
        }
      }
      await Promise.all((await db.col`SELECT term_id FROM wp_term_node WHERE page_id = ${pid}`).map((tid) => assignTerm(app, copy.id, Number(tid))));
      notice = await t`Duplicated "${origTitle}" as draft #${copy.id}.`;
    }
  }

  // backend and system are no site pages; a page without its own access inherits it
  const internal = sql`SELECT id FROM (WITH RECURSIVE internal(id) AS (
      SELECT id FROM page WHERE basis = ${1} AND type = ${"p"} AND name IN (${"backend"}, ${"system"})
      UNION ALL SELECT c.id FROM page c JOIN internal i ON c.basis = i.id
    ) SELECT id FROM internal) internal_pages`;
  const isPublic = sql`(COALESCE(p.access, 0) > 0 OR p.id IN (SELECT id FROM (WITH RECURSIVE up(id, parent) AS (
      SELECT id, basis FROM page WHERE type = ${"p"} AND access IS NULL
      UNION ALL SELECT up.id, above.basis FROM up JOIN page above ON above.id = up.parent WHERE above.access IS NULL
    ) SELECT up.id FROM up JOIN page above ON above.id = up.parent WHERE above.access > 0) inherited))`;

  const query = ctx.req.query;
  const filter = query.status ?? "all";
  const catFilter = (query.cat ?? "").trim();
  const search = (query.q ?? "").trim().toLowerCase();

  const baseWhere = sql`p.type = ${"p"} AND p.id != ${1} AND p.id NOT IN (${internal}) AND (p.name IS NULL OR p.name = ${""} OR p.searchable = ${true})`;
  const statusCond = filter === "pending"
    ? sql`AND m.status = ${"pending_review"}`
    : filter === "published"
    ? sql`AND COALESCE(m.status, ${""}) != ${"pending_review"} AND ${isPublic}`
    : filter === "draft"
    ? sql`AND COALESCE(m.status, ${""}) != ${"pending_review"} AND NOT ${isPublic}`
    : filter === "sticky"
    ? sql`AND m.sticky = ${true}`
    : sql``;
  const catCond = catFilter
    ? sql`AND EXISTS (SELECT 1 FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id WHERE tn.page_id = p.id AND t.taxonomy = ${"category"} AND t.slug = ${catFilter})`
    : sql``;
  const searchLike = search ? `%${search.replace(/[!%_]/g, "!$&")}%` : "";
  const searchCond = search
    ? sql`AND (LOWER(COALESCE(p.name, ${""})) LIKE ${searchLike} ESCAPE '!' OR EXISTS (SELECT 1 FROM text_lang tl WHERE tl.text_id = p.title_id AND LOWER(tl.text) LIKE ${searchLike} ESCAPE '!'))`
    : sql``;

  const [countRow, filteredTotal, userRows, allCategories, url] = await Promise.all([
    db.row`SELECT
        COUNT(*) AS all_n,
        SUM(CASE WHEN m.status = ${"pending_review"} THEN 1 ELSE 0 END) AS pending_n,
        SUM(CASE WHEN COALESCE(m.status, ${""}) != ${"pending_review"} AND ${isPublic} THEN 1 ELSE 0 END) AS published_n,
        SUM(CASE WHEN COALESCE(m.status, ${""}) != ${"pending_review"} AND NOT ${isPublic} THEN 1 ELSE 0 END) AS draft_n,
        SUM(CASE WHEN m.sticky = ${true} THEN 1 ELSE 0 END) AS sticky_n
      FROM page p LEFT JOIN wp_page_meta m ON m.page_id = p.id
      WHERE ${baseWhere}`,
    db.one`SELECT COUNT(*) FROM page p LEFT JOIN wp_page_meta m ON m.page_id = p.id
      WHERE ${baseWhere} ${statusCond} ${catCond} ${searchCond}`,
    db.query`SELECT id, username FROM usr ORDER BY username`,
    db.query`SELECT slug, name FROM wp_term WHERE taxonomy = ${"category"} ORDER BY name`,
    node.page().then((p) => p.url()),
  ]);
  const counts = {
    all: Number(countRow?.all_n ?? 0),
    published: Number(countRow?.published_n ?? 0),
    draft: Number(countRow?.draft_n ?? 0),
    pending: Number(countRow?.pending_n ?? 0),
    sticky: Number(countRow?.sticky_n ?? 0),
  };
  const users = new Map(userRows.map((u) => [Number(u.id), String(u.username)]));
  const { offset, perPage, pager } = pagerFor(Number(filteredTotal ?? 0), query.p, 25);

  const pageRows = await db.query`SELECT p.id, p.access, m.author_id, m.status AS meta_status, m.sticky
    FROM page p LEFT JOIN wp_page_meta m ON m.page_id = p.id
    WHERE ${baseWhere} ${statusCond} ${catCond} ${searchCond}
    ORDER BY COALESCE(m.sticky, ${false}) DESC, p.id DESC
    LIMIT ${perPage} OFFSET ${offset}`;

  const visibleIds = pageRows.map((r) => Number(r.id));
  const [termRows, pwRows] = visibleIds.length
    ? await Promise.all([
      db.query`SELECT tn.page_id, t.name FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id WHERE ${sql.in("tn.page_id", visibleIds)} ORDER BY t.taxonomy, t.name`,
      db.query`SELECT page_id, hint FROM wp_page_password WHERE ${sql.in("page_id", visibleIds)}`.catch(() => []),
    ])
    : [[], []];
  const pwHints = new Map(pwRows.map((r) => [Number(r.page_id), String(r.hint ?? "")]));
  const termsByPage = new Map<number, string[]>();
  for (const tr of termRows) termsByPage.getOrInsertComputed(Number(tr.page_id), () => []).push(String(tr.name));

  const resolvedRows = await Promise.all(pageRows.map(async (r) => {
    const p = await cm.node(Number(r.id));
    const [titleObj, pageUrl, isPub] = await Promise.all([p.showTitle(), p.url(), p.isPublic()]);
    const status: "published" | "draft" | "pending" = r.meta_status === "pending_review" ? "pending" : isPub ? "published" : "draft";
    return { p, meta: r, sticky: !!r.sticky, status, title: titleObj.plain() || String(p.vs.name || `#${p.id}`), url: pageUrl };
  }));

  const fields = cm.formFields(node);
  const items = [];
  const dialogs = [];
  for (const { p, meta, sticky, status, title, url } of resolvedRows) {
    const termNames = termsByPage.get(p.id) ?? [];

    const authorId = Number(meta?.author_id ?? 0);
    const author = users.get(authorId) ?? "—";
    const statusLabel = status === "published" ? t`Published` : status === "pending" ? t`Pending Review` : t`Draft`;
    const onlineStartVal = toDatetimeLocal(p.vs.online_start);
    const isProtected = pwHints.has(p.id);
    const pwHint = pwHints.get(p.id) ?? "";
    const dlgId = `wp-qe-${p.id}`;

    items.push(html.async`<tr>
      <td style="width:1.75rem"><input type=checkbox name=ids value="${p.id}" form=wp-bulk-form aria-label="${t`Select`} ${title}">
      <td>
        ${sticky ? html.async`<small class=u2-badge>${t`Pinned`}</small> ` : ""}${isProtected ? html.async`<small class=u2-badge style="--color:var(--gray)">${t`Protected`}</small> ` : ""}<b><a href="${backend.toUrl(url, { cms_editmode: 1 })}">${title}</a></b>
        <form method=post class=wp-row-actions>${fields}
          <a href="${backend.toUrl(url, { cms_editmode: 1 })}">${t`Edit`}</a>
          <button type=button class=u2-unstyle command=show-modal commandfor="${dlgId}">${t`Quick Edit`}</button>
          <a href="${url}" target=_blank>${t`View`}</a>
          ${status !== "published" ? html.async`<button class=u2-unstyle name=publish_id value="${p.id}">${t`Publish`}</button>` : ""}
          <button class=u2-unstyle name=toggle_sticky value="${p.id}">${sticky ? t`Unpin` : t`Pin`}</button>
          <button class=u2-unstyle name=duplicate_id value="${p.id}">${t`Duplicate`}</button>
          <button class=u2-unstyle name=preview_id value="${p.id}">${t`Preview Link`}</button>
        </form>
      <td>${author}
      <td><div style="display:flex;flex-wrap:wrap;gap:.25rem;max-width:16rem">${termNames.slice(0, 4).map((n) => html`<small class=u2-badge style="--color:var(--gray)">${n}</small>`)}${termNames.length > 4 ? html`<small class=u2-badge style="--color:var(--gray)">+${termNames.length - 4}</small>` : ""}</div>
      <td><small class=u2-badge style="--color:var(--${status === "published" ? "green" : status === "pending" ? "orange" : "gray"})">${statusLabel}</small>
    </tr>`);

    dialogs.push(renderDialog(dlgId, html.async`${t`Quick Edit`} · ${title}`, html.async`<form id="${dlgId}-f" method=post class=wp-form>${fields}
        <label>${t`Title`} <input name=qe_title value="${title}" required autofocus></label>
        <div class=u2-grid style="--u2-Gap:.75rem">
          <label>${t`Status`}
            <select name=qe_status>
              <option value=published${status === "published" ? " selected" : ""}>${t`Published`}</option>
              <option value=draft${status === "draft" ? " selected" : ""}>${t`Draft`}</option>
              <option value=pending${status === "pending" ? " selected" : ""}>${t`Pending Review`}</option>
            </select>
          </label>
          <label>${t`Author`}
            <select name=qe_author>
              <option value=0>—</option>
              ${userRows.map((u) => html`<option value="${u.id}"${Number(u.id) === authorId ? " selected" : ""}>${u.username}</option>`)}
            </select>
          </label>
        </div>
        <label>${t`Publish date`} <input type=datetime-local name=qe_online_start value="${onlineStartVal}"></label>
        <div class=u2-grid style="--u2-Gap:.75rem">
          <label>${t`Page password`} <input type=password name=qe_password autocomplete=new-password placeholder="${isProtected ? t`•••••• (leave blank to keep)` : t`Optional visitor password`}"></label>
          <label>${t`Password hint`} <input name=qe_password_hint value="${pwHint}" placeholder="${t`Optional hint`}"></label>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:1rem">
          <label style="display:inline-flex;align-items:center;gap:.4rem"><input type=checkbox name=qe_sticky value=1${sticky ? " checked" : ""}> ${t`Pin to top`}</label>
          ${isProtected ? html.async`<label style="display:inline-flex;align-items:center;gap:.4rem"><input type=checkbox name=qe_remove_password value=1> ${t`Remove password`}</label>` : ""}
        </div>
      </form>`, html.async`<button form="${dlgId}-f" name=quick_edit value="${p.id}">${t`Update`}</button>`, t));
  }

  const qs = (status: string, p?: number) => backend.toUrl(url, { status, ...catFilter && { cat: catFilter }, ...search && { q: search }, ...p && { p } });
  const tabs = renderTabs(filter, qs, [
    ["all", t`All`, counts.all],
    ["published", t`Published`, counts.published],
    ["draft", t`Draft`, counts.draft],
    ["pending", t`Pending`, counts.pending],
    ["sticky", t`Pinned`, counts.sticky],
  ]);

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -main">
      <div class=-head>${t`All Posts & Pages`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <div class=wp-toolbar>
        ${tabs}
        <form method=get>${backend.toFields(url)}
          <input type=hidden name=status value="${filter}">
          ${allCategories.length ? html.async`<select name=cat aria-label="${t`Category`}">
            <option value="">${t`All categories`}</option>
            ${allCategories.map((c) => html`<option value="${c.slug}"${catFilter === String(c.slug) ? " selected" : ""}>${c.name}</option>`)}
          </select>` : ""}
          <input type=search name=q value="${query.q}" placeholder="${t`Search posts & pages`}…">
          <button>${t`Filter`}</button>
        </form>
      </div>
      <form id=wp-bulk-form method=post class=wp-toolbar style="padding-top:0">${fields}
        <div class=u2-flex style="--u2-Gap:.4rem; align-items:center">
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
          <th class=wp-check-col><input type=checkbox aria-label="${t`Select all`}" data-select-all=wp-bulk-form>
          <th>${t`Title`}<th>${t`Author`}<th>${t`Categories & Tags`}<th>${t`Status`}
        </tr></thead>
        <tbody>${items}</tbody>
      </table>
      ${pager((p) => qs(filter, p), t)}
      ${dialogs}
    </div>

    <div class="u2-card -side">
      <div class=-head>${t`Quick Draft`}</div>
      <form method=post class=wp-form>${fields}
        <label>${t`Title`} <input name=title required placeholder="${t`What's on your mind?`}"></label>
        <label>${t`Category`} <input name=category placeholder="${t`News`}"></label>
        <label>${t`Content`} <textarea name=body rows=5 placeholder="${t`Write a quick note…`}"></textarea></label>
        <div class=u2-flex style="--u2-Gap:.5rem; align-items:center">
          <button name=quick_save value=draft>${t`Save Draft`}</button>
          <button name=quick_save value=publish>${t`Publish`}</button>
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

export const cms = { node: { access: 1, render, js: ["../wp.workflow/pub/selectAll.js"] } };

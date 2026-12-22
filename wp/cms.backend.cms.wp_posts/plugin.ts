import { AccessError, hee, html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { setPagePassword } from "../wp.password/mod.ts";
import { assignTerm, ensureTerm } from "../wp.taxonomy/mod.ts";
import { createPreviewToken, renderPager, sitePages, upsertPageMeta as upsertMeta } from "../wp.workflow/mod.ts";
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
    const rawIds = Array.isArray(vars.ids) ? vars.ids : vars.ids ? [vars.ids] : [];
    const ids = rawIds.map(Number).filter((n) => n > 0);
    const action = vars.bulk_action;
    for (const pid of ids) {
      const target = await editable(pid);
      if (!target) continue;
      if (action === "publish") {
        await target.set({ access: 1, searchable: true });
        await upsertMeta(app, pid, { status: "approved" });
      } else if (action === "draft") {
        await target.set({ access: 0, searchable: false });
        await upsertMeta(app, pid, { status: "approved" });
      } else if (action === "pending") {
        await upsertMeta(app, pid, { status: "pending_review" });
      } else if (action === "pin") {
        await upsertMeta(app, pid, { sticky: true });
      } else if (action === "unpin") {
        await upsertMeta(app, pid, { sticky: false });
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
    await upsertMeta(app, pid, { status: "pending_review", authorId: ctx.user?.id ?? 0 });
    notice = await t`Marked #${pid} as Pending Review.`;
  }
  if (vars.toggle_sticky && await editable(vars.toggle_sticky)) {
    const pid = Number(vars.toggle_sticky);
    const sticky = await db.one`SELECT sticky FROM wp_page_meta WHERE page_id = ${pid}`;
    await upsertMeta(app, pid, { sticky: !sticky, authorId: ctx.user?.id ?? 0 });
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

  const [metaRows, pwRows, userRows, termRows, allCategories, allPages] = await Promise.all([
    db.query`SELECT * FROM wp_page_meta`,
    db.query`SELECT page_id, hint FROM wp_page_password`.catch(() => []),
    db.query`SELECT id, username FROM usr ORDER BY username`,
    db.query`SELECT tn.page_id, t.taxonomy, t.slug, t.name FROM wp_term_node tn JOIN wp_term t ON t.id = tn.term_id ORDER BY t.taxonomy, t.name`,
    db.query`SELECT slug, name FROM wp_term WHERE taxonomy = ${"category"} ORDER BY name`,
    sitePages(app, 500),
  ]);
  const metas = new Map(metaRows.map((r) => [Number(r.page_id), r]));
  const pwHints = new Map(pwRows.map((r) => [Number(r.page_id), String(r.hint ?? "")]));
  const users = new Map(userRows.map((u) => [Number(u.id), String(u.username)]));
  const termsByPage = new Map<number, string[]>();
  const catsByPage = new Map<number, Set<string>>();
  for (const tr of termRows) {
    const pid = Number(tr.page_id);
    termsByPage.getOrInsertComputed(pid, () => []).push(String(tr.name));
    if (tr.taxonomy === "category") catsByPage.getOrInsertComputed(pid, () => new Set()).add(String(tr.slug));
  }

  const filter = String(ctx.req.query.status ?? "all");
  const catFilter = String(ctx.req.query.cat ?? "").trim();
  const search = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const pageNo = Math.max(1, Number(ctx.req.query.p) || 1);
  const PER_PAGE = 25;

  const counts = { all: 0, published: 0, draft: 0, pending: 0, sticky: 0 };
  const candidates = allPages.filter((p) => !p.vs.name || p.vs.searchable);
  const publics = await Promise.all(candidates.map((p) => p.isPublic()));
  const matched: { p: Node; meta?: Row; sticky: boolean; status: "published" | "draft" | "pending" }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i], meta = metas.get(p.id), sticky = !!meta?.sticky;
    const status = meta?.status === "pending_review" ? "pending" : publics[i] ? "published" : "draft";
    counts.all++;
    counts[status]++;
    if (sticky) counts.sticky++;

    if ((filter === "published" || filter === "draft" || filter === "pending") && status !== filter) continue;
    if (filter === "sticky" && !sticky) continue;
    if (catFilter && !catsByPage.get(p.id)?.has(catFilter)) continue;
    matched.push({ p, meta, sticky, status });
  }

  // Filter by search if present, otherwise paginate directly before resolving titles/URLs.
  let pageSlice = matched;
  if (search) {
    const titles = await Promise.all(matched.map((m) => m.p.showTitle().then((t) => t.plain() || String(m.p.vs.name || `#${m.p.id}`))));
    pageSlice = matched.filter((_, i) => titles[i].toLowerCase().includes(search));
  }
  const totalPages = Math.max(1, Math.ceil(pageSlice.length / PER_PAGE));
  const curPage = Math.min(pageNo, totalPages);
  const visibleRows = pageSlice.slice((curPage - 1) * PER_PAGE, curPage * PER_PAGE);

  const resolvedRows = await Promise.all(visibleRows.map(async (row) => {
    const [titleObj, url] = await Promise.all([row.p.showTitle(), row.p.url()]);
    return { ...row, title: titleObj.plain() || String(row.p.vs.name || `#${row.p.id}`), url };
  }));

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
        <form method=post class=wp-row-actions>${node.cms.formFields(node)}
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

    dialogs.push(html.async`<dialog id="${dlgId}" closedby=any aria-labelledby="${dlgId}-t" style="width:min(36rem, 92vw)">
      <header>
        <strong id="${dlgId}-t">${t`Quick Edit`} · ${title}</strong>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </header>
      <form id="${dlgId}-f" method=post class=wp-form>${node.cms.formFields(node)}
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
              <option value="0">—</option>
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
      </form>
      <footer style="justify-content:flex-end">
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}">${t`Cancel`}</button>
        <button form="${dlgId}-f" name=quick_edit value="${p.id}">${t`Update`}</button>
      </footer>
    </dialog>`);
  }

  const url = await (await node.page()).url();
  const qs = (status: string, p?: number) => backend.toUrl(url, { status, ...catFilter && { cat: catFilter }, ...search && { q: search }, ...p && { p } });
  const tabs = ([
    ["all", t`All`, counts.all],
    ["published", t`Published`, counts.published],
    ["draft", t`Draft`, counts.draft],
    ["pending", t`Pending`, counts.pending],
    ["sticky", t`Pinned`, counts.sticky],
  ] as const).map(([key, label, n]) =>
    html.async`<a href="${qs(key)}" class="${filter === key ? "-active" : ""}">${label} <small>(${n})</small></a>`
  );

  return html.async`<div class="u2-flex wp-split">
    <div class="u2-card -main">
      <div class=-head>${t`All Posts & Pages`}</div>
      ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
      <div class=wp-toolbar>
        <nav class=wp-tabs>${tabs}</nav>
        <form method=get>${backend.toFields(url)}
          <input type=hidden name=status value="${filter}">
          ${allCategories.length ? html.async`<select name=cat aria-label="${t`Category`}">
            <option value="">${t`All categories`}</option>
            ${allCategories.map((c) => html`<option value="${c.slug}"${catFilter === String(c.slug) ? " selected" : ""}>${c.name}</option>`)}
          </select>` : ""}
          <input type=search name=q value="${ctx.req.query.q}" placeholder="${t`Search posts & pages`}…">
          <button>${t`Filter`}</button>
        </form>
      </div>
      <form id=wp-bulk-form method=post class=wp-toolbar style="padding-top:0">${node.cms.formFields(node)}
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
      ${renderPager(curPage, totalPages, pageSlice.length, (p) => qs(filter, p), t)}
      ${dialogs}
    </div>

    <div class="u2-card -side">
      <div class=-head>${t`Quick Draft`}</div>
      <form method=post class=wp-form>${node.cms.formFields(node)}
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

export const cms = { node: { access: 1, render, js: ["pub/main.js"] } };

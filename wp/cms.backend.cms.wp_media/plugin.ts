import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { countFiles, fileUses, listFiles, upsertFileMeta } from "../wp.media/mod.ts";
import { pagerFor } from "../wp.workflow/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

const copyBtn = (url: string) => html`<button type=button class=u2-unstyle data-copy-url="${url}" data-copied=Copied>Copy URL</button>`;

const actions = (id: unknown, url: string) => html`<button type=button class=u2-unstyle command=show-modal commandfor="wp-media-${id}">Details</button>
  ${copyBtn(url)}
  <a href="${url}" target=_blank>Open</a>`;

const FILE_SVG = html.raw(`<svg width=36 height=36 viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width="1.5" opacity="0.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`);

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Media Library", de: "Mediathek" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const app = node.app, { db } = app;
  const t = app.t.in(name);
  let notice = "";

  if (vars.upload_media && ctx.req.files.media_file) {
    const uploaded = await ctx.req.files.media_file;
    if (uploaded && uploaded.size > 0) {
      const stored = await app.dbFiles.add();
      await stored.replaceFromUpload(uploaded);
      await stored.setVs({ access: 1 });
      const folderVal = String(vars.upload_folder ?? "").trim();
      const altVal = String(vars.upload_alt ?? "").trim();
      if (folderVal || altVal) await upsertFileMeta(app, stored.id, { alt: altVal, folder: folderVal });
      notice = `Uploaded "${uploaded.name}" (#${stored.id}).`;
    }
  }

  if (vars.save_meta && vars.file_id) {
    const fileId = Number(vars.file_id);
    await upsertFileMeta(app, fileId, {
      alt: String(vars.alt ?? ""),
      caption: String(vars.caption ?? ""),
      copyright: String(vars.copyright ?? ""),
      folder: String(vars.folder ?? ""),
    });
    notice = `Saved metadata for file #${fileId}.`;
  }
  if (vars.delete_media && vars.file_id) {
    const fileId = Number(vars.file_id);
    if (await db.one`SELECT 1 FROM file f WHERE f.id = ${fileId} AND ${fileUses(app)} = 0`) {
      await (await app.dbFiles.file(fileId)).remove();
      notice = `Deleted unused file #${fileId}.`;
    }
  }

  const url = await (await node.page()).url();
  const query = ctx.req.query;
  const q = (query.q ?? "").trim().toLowerCase();
  const type = (query.type ?? "").trim().toLowerCase();
  const folder = (query.folder ?? "").trim().toLowerCase();
  const view = query.view === "list" ? "list" : "grid";
  const unusedOnly = query.unused === "1";
  const showEmpty = query.empty === "1";

  const hasFilter = !!(q || type || folder || showEmpty);
  const [total, unusedCount, folderRows, filteredCount] = await Promise.all([
    db.one`SELECT COUNT(*) FROM file WHERE size > 0 AND name != ${""}`,
    db.one`SELECT COUNT(*) FROM file f WHERE size > 0 AND name != ${""} AND ${fileUses(app)} = 0`,
    db.col`SELECT DISTINCT folder FROM wp_file_meta WHERE folder != ${""} ORDER BY folder`,
    hasFilter ? countFiles(app, { q, type, folder, unused: unusedOnly, empty: showEmpty }) : Promise.resolve(-1),
  ]);
  const matchedTotal = filteredCount >= 0 ? filteredCount : Number(unusedOnly ? unusedCount : total);
  const { offset, perPage, pager } = pagerFor(matchedTotal, query.p, 48);
  const files = await listFiles(app, { q, type, folder, unused: unusedOnly, empty: showEmpty, limit: perPage, offset });
  const folders = folderRows.map(String);

  const resolved = await Promise.all(files.map(async (f) => {
    const mime = String(f.mime ?? ""), isImage = mime.startsWith("image/");
    const dbFile = await app.dbFiles.file(Number(f.id));
    const [url, thumbUrl] = await Promise.all([
      dbFile.url(),
      isImage && mime !== "image/svg+xml" ? dbFile.url({ w: 320, h: 220, fit: "cover" }) : "",
    ]);
    const thumb = isImage ? html`<img src="${thumbUrl || url}" alt="${f.alt || f.name}" loading=lazy>` : FILE_SVG;
    const preview = isImage ? html`<img src="${url}" alt="${f.alt || f.name}" loading=lazy>` : FILE_SVG;
    const kb = Math.max(1, Math.round(Number(f.size || 0) / 1024));
    return { f, url, thumb, preview, kb };
  }));

  const fields = node.cms.formFields(node);
  const dialogs = resolved.map(({ f, url, preview, kb }) => {
    const dlgId = `wp-media-${f.id}`;
    return html.async`<dialog id="${dlgId}" closedby=any aria-labelledby="${dlgId}-t" style="width:min(36rem, 92vw)">
      <header>
        <strong id="${dlgId}-t">${f.name || `#${f.id}`}</strong>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </header>
      <div>
        <div class=wp-media-preview>${preview}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.85rem;font-size:.85rem">
          <small>${f.mime || "file"} · ${kb} KB · Used ${f.uses}×</small>
          <span style="display:flex;gap:.6rem">
            ${copyBtn(url)}
            <a href="${url}" target=_blank>Open ↗</a>
          </span>
        </div>
        <form id="${dlgId}-f" method=post class=wp-form>${fields}
          <input type=hidden name=file_id value="${f.id}">
          <div class=u2-grid style="--u2-Gap:.75rem">
            <label>${t`Alt text`} <input name=alt value="${f.alt}" placeholder="Describe image…" autofocus></label>
            <label>${t`Folder`} <input name=folder value="${f.folder}" placeholder="e.g. Hero"></label>
          </div>
          <label>${t`Caption`} <input name=caption value="${f.caption}" placeholder="Caption"></label>
          <label>${t`Copyright`} <input name=copyright value="${f.copyright}" placeholder="Author / License"></label>
        </form>
      </div>
      <footer style="justify-content:flex-end">
        ${Number(f.uses || 0) === 0 ? html.async`<button form="${dlgId}-f" name=delete_media value=1 class="u2-unstyle -danger" style="margin-inline-end:auto">${t`Delete Unused File`}</button>` : ""}
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}">${t`Cancel`}</button>
        <button form="${dlgId}-f" name=save_meta value=1>${t`Save Metadata`}</button>
      </footer>
    </dialog>`;
  });

  const content = !resolved.length
    ? html.async`<p><small>${t`No media files found. Upload a file or adjust filters.`}</small></p>`
    : view === "grid"
    ? html`<div class=u2-grid>${resolved.map(({ f, url, thumb, kb }) => html`<div class=wp-media-tile>
        <div class=-thumb>${thumb}</div>
        <div class=-meta>
          <div class=-name title="${f.name}">${f.name || `#${f.id}`}</div>
          <small>${f.mime || "file"} · ${kb} KB · ${f.uses}×</small>
          <div class=wp-row-actions>
            ${actions(f.id, url)}
          </div>
        </div>
      </div>`)}</div>`
    : html`<table class=u2-table>
        <thead><tr><th>Preview<th>File<th>Folder<th>Alt text<th></tr></thead>
        <tbody>${resolved.map(({ f, url, thumb, kb }) => html`<tr>
          <td style="width:4.5rem">${thumb}
          <td><b>${f.name || `#${f.id}`}</b><br><small>${f.mime} · ${kb} KB · ${f.uses}×</small>
          <td>${f.folder ? html`<small class=u2-badge style="--color:var(--gray)">${f.folder}</small>` : "—"}
          <td><small>${f.alt || "—"}</small>
          <td style="white-space:nowrap">
            <div class=wp-row-actions style="margin-top:0">
              ${actions(f.id, url)}
            </div>
        </tr>`)}</tbody>
      </table>`;

  const pageLink = (p: number) => backend.toUrl(url, { view, ...unusedOnly && { unused: 1 }, ...q && { q: query.q }, ...type && { type }, ...folder && { folder }, ...showEmpty && { empty: 1 }, p });
  return html.async`<div class=u2-card style="flex:1 1 auto">
    <div class="-head u2-flex">
      <span>${t`Media Library`} (${matchedTotal})</span>
      <button type=button class=wp-head-btn command=show-modal commandfor=wp-media-upload>${t`+ Upload Media`}</button>
    </div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <div class=wp-toolbar>
      <nav class=wp-tabs>
        <a href="${backend.toUrl(url, { view: "grid", ...unusedOnly && { unused: 1 } })}" class="${view === "grid" ? "-active" : ""}">Grid</a>
        <a href="${backend.toUrl(url, { view: "list", ...unusedOnly && { unused: 1 } })}" class="${view === "list" ? "-active" : ""}">List</a>
        <a href="${backend.toUrl(url, { view })}" class="${!unusedOnly ? "-active" : ""}">All <small>(${Number(total)})</small></a>
        <a href="${backend.toUrl(url, { view, unused: 1 })}" class="${unusedOnly ? "-active" : ""}">Unused <small>(${Number(unusedCount)})</small></a>
      </nav>
      <form method=get>${backend.toFields(url)}
        <input type=hidden name=view value="${view}">
        <input type=search name=q value="${query.q}" placeholder="${t`Search media`}…">
        <select name=type>
          <option value="">All types</option>
          <option value="image/"${type === "image/" ? " selected" : ""}>Images</option>
          <option value="video/"${type === "video/" ? " selected" : ""}>Videos</option>
          <option value="application/pdf"${type === "application/pdf" ? " selected" : ""}>PDF</option>
        </select>
        <select name=folder>
          <option value="">All folders</option>
          ${folders.map((fl) => html`<option value="${fl}"${folder === fl.toLowerCase() ? " selected" : ""}>${fl}</option>`)}
        </select>
        <button>${t`Filter`}</button>
      </form>
    </div>
    <div>${content}</div>
    ${pager(pageLink, t)}

    <dialog id=wp-media-upload closedby=any aria-labelledby=wp-media-upload-t style="width:min(36rem, 92vw)">
      <header>
        <strong id=wp-media-upload-t>${t`Upload New Media`}</strong>
        <button type=button class=u2-unstyle command=close commandfor=wp-media-upload aria-label="${t`Close`}">×</button>
      </header>
      <form id=wp-media-upload-f method=post enctype="multipart/form-data" class=wp-form>${fields}
        <label>${t`Select file`} <input type=file name=media_file required autofocus></label>
        <div class=u2-grid style="--u2-Gap:.75rem">
          <label>${t`Alt text (optional)`} <input name=upload_alt placeholder="Describe image…"></label>
          <label>${t`Folder (optional)`} <input name=upload_folder placeholder="e.g. Hero"></label>
        </div>
      </form>
      <footer style="justify-content:flex-end">
        <button type=button class=u2-unstyle command=close commandfor=wp-media-upload>${t`Cancel`}</button>
        <button form=wp-media-upload-f name=upload_media value=1>${t`Upload`}</button>
      </footer>
    </dialog>
    ${dialogs}
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM file WHERE size > 0`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`media files`}</div>`;
}

export const cms = { node: { access: 1, render, js: ["pub/main.js"] } };

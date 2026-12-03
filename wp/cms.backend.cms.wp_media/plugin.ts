import { fs, html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

const FILE_SVG = html.raw(`<svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`);

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Media Library", de: "Mediathek" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db, t } = node.app;
  let notice = "";

  if (vars.upload_media && ctx.req.files.media_file) {
    const uploaded = await ctx.req.files.media_file;
    if (uploaded && uploaded.size > 0) {
      const bytes = await fs.bytes(uploaded.tmpPath);
      const stored = await node.app.dbFiles.add(new File([bytes], uploaded.name, { type: uploaded.type }));
      await stored.setVs({ access: 1 });
      const folderVal = String(vars.upload_folder ?? "").trim();
      const altVal = String(vars.upload_alt ?? "").trim();
      if (folderVal || altVal) {
        await db.exec`INSERT INTO wp_file_meta (file_id, alt, caption, title, description, copyright, folder, updated) VALUES (${stored.id}, ${altVal}, ${""}, ${""}, ${""}, ${""}, ${folderVal}, ${unixTime()})`;
      }
      notice = `Uploaded "${uploaded.name}" (#${stored.id}).`;
    }
  }

  if (vars.save_meta && vars.file_id) {
    const fileId = Number(vars.file_id);
    const vals = {
      alt: String(vars.alt ?? "").trim(),
      caption: String(vars.caption ?? "").trim(),
      copyright: String(vars.copyright ?? "").trim(),
      folder: String(vars.folder ?? "").trim(),
      updated: unixTime(),
    };
    const exists = await db.one`SELECT 1 FROM wp_file_meta WHERE file_id = ${fileId}`;
    if (exists) {
      await db.exec`UPDATE wp_file_meta SET alt = ${vals.alt}, caption = ${vals.caption}, copyright = ${vals.copyright}, folder = ${vals.folder}, updated = ${vals.updated} WHERE file_id = ${fileId}`;
    } else {
      await db.exec`INSERT INTO wp_file_meta (file_id, alt, caption, title, description, copyright, folder, updated) VALUES (${fileId}, ${vals.alt}, ${vals.caption}, ${""}, ${""}, ${vals.copyright}, ${vals.folder}, ${vals.updated})`;
    }
    notice = `Saved metadata for file #${fileId}.`;
  }

  const q = String(ctx.req.query.q ?? "").trim().toLowerCase();
  const type = String(ctx.req.query.type ?? "").trim().toLowerCase();
  const folder = String(ctx.req.query.folder ?? "").trim().toLowerCase();
  const view = ctx.req.query.view === "list" ? "list" : "grid";
  const showEmpty = ctx.req.query.empty === "1";

  const all = await db.query<Row>`SELECT f.id, f.name, f.mime, f.size,
      m.alt, m.caption, m.copyright, m.folder,
      (SELECT COUNT(*) FROM page_file pf WHERE pf.file_id = f.id) AS uses
    FROM file f LEFT JOIN wp_file_meta m ON m.file_id = f.id
    ORDER BY f.id DESC LIMIT 200`;

  const folders = [...new Set(all.map((r) => String(r.folder ?? "")).filter(Boolean))].sort();
  const files = all.filter((r) => {
    if (!showEmpty && (!Number(r.size) || !String(r.name ?? "").trim())) return false;
    if (type && !String(r.mime ?? "").toLowerCase().startsWith(type)) return false;
    if (folder && String(r.folder ?? "").toLowerCase() !== folder) return false;
    if (q && !`${r.name ?? ""} ${r.alt ?? ""} ${r.caption ?? ""} ${r.copyright ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const mediaInfo = async (f: Row) => {
    const mime = String(f.mime ?? "");
    const dbFile = await node.app.dbFiles.file(Number(f.id));
    const url = await dbFile.url();
    if (!mime.startsWith("image/")) return { url, thumb: FILE_SVG };
    const src = mime === "image/svg+xml"
      ? url
      : await dbFile.url({ w: 320, h: 220, fit: "cover" });
    return { url, thumb: html`<img src="${src}" alt="${f.alt || f.name || ""}" loading=lazy>` };
  };

  const content = !files.length
    ? html.async`<p><small>${t`No media files found. Upload a file above or adjust filters.`}</small></p>`
    : view === "grid"
    ? html.async`<div class=wp-media-grid>${files.map(async (f) => {
        const { url, thumb } = await mediaInfo(f);
        return html.async`<div class=wp-media-tile>
          <div class=-thumb>${thumb}</div>
          <div class=-meta>
            <div class=-name title="${f.name}">${f.name || `#${f.id}`}</div>
            <small>${f.mime || "file"} · ${Math.max(1, Math.round(Number(f.size || 0) / 1024))} KB · ${f.uses}×</small>
            <div style="display:flex;gap:.5rem;margin-top:.35rem;font-size:.8rem">
              <button type=button class=u2-unstyle data-copy-url="${url}" onclick="navigator.clipboard?.writeText(new URL(this.dataset.copyUrl,location.origin).href);const t=this.textContent;this.textContent='Copied';setTimeout(()=>this.textContent=t,1200)">Copy URL</button>
              <a href="${url}" target=_blank>Open</a>
            </div>
            <details>
              <summary>Edit metadata</summary>
              <form method=post class=wp-form style="margin-top:.4rem">${node.cms.formFields(node)}
                <input type=hidden name=file_id value="${f.id}">
                <label>Alt <input name=alt value="${f.alt ?? ""}" placeholder="Alt text"></label>
                <label>Caption <input name=caption value="${f.caption ?? ""}" placeholder="Caption"></label>
                <label>Copyright <input name=copyright value="${f.copyright ?? ""}" placeholder="Author / License"></label>
                <label>Folder <input name=folder value="${f.folder ?? ""}" placeholder="e.g. Hero"></label>
                <button name=save_meta value=1>Save</button>
              </form>
            </details>
          </div>
        </div>`;
      })}</div>`
    : html.async`<table class=u2-table>
        <thead><tr><th>Preview<th>File<th>Metadata</tr></thead>
        <tbody>${files.map(async (f) => {
          const { url, thumb } = await mediaInfo(f);
          return html.async`<tr>
            <td style="width:4.5rem">${thumb}
            <td><b>${f.name || `#${f.id}`}</b><br><small>${f.mime} · ${Math.max(1, Math.round(Number(f.size || 0) / 1024))} KB · ${f.uses}×</small>
              <div style="display:flex;gap:.5rem;margin-top:.25rem;font-size:.8rem">
                <button type=button class=u2-unstyle data-copy-url="${url}" onclick="navigator.clipboard?.writeText(new URL(this.dataset.copyUrl,location.origin).href);const t=this.textContent;this.textContent='Copied';setTimeout(()=>this.textContent=t,1200)">Copy URL</button>
                <a href="${url}" target=_blank>Open</a>
              </div>
            <td><form method=post class=u2-flex style="gap:.35rem">${node.cms.formFields(node)}
              <input type=hidden name=file_id value="${f.id}">
              <input name=alt value="${f.alt ?? ""}" placeholder="Alt text" size=16>
              <input name=caption value="${f.caption ?? ""}" placeholder="Caption" size=16>
              <input name=copyright value="${f.copyright ?? ""}" placeholder="Copyright" size=12>
              <input name=folder value="${f.folder ?? ""}" placeholder="Folder" size=10>
              <button name=save_meta value=1>Save</button>
            </form>
          </tr>`;
        })}</tbody>
      </table>`;

  return html.async`<div class=u2-card style="flex:1">
    <div class=-head>${t`Media Library`} (${files.length})</div>
    ${notice ? html`<u2-alert open variant=success>${notice}</u2-alert>` : ""}
    <details style="padding:.65rem 1rem;border-bottom:1px solid var(--wp-border,color-mix(in srgb,currentColor 14%,transparent))">
      <summary style="cursor:pointer;font-weight:600">${t`+ Add New Media File`}</summary>
      <form method=post enctype="multipart/form-data" class=wp-form style="padding:.6rem 0 .2rem">${node.cms.formFields(node)}
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(12rem,1fr));gap:.6rem;align-items:end">
          <label>${t`File`} <input type=file name=media_file required></label>
          <label>${t`Alt text (optional)`} <input name=upload_alt placeholder="Describe image…"></label>
          <label>${t`Folder (optional)`} <input name=upload_folder placeholder="e.g. Hero"></label>
          <div><button name=upload_media value=1>${t`Upload`}</button></div>
        </div>
      </form>
    </details>
    <div class=wp-toolbar>
      <nav class=wp-tabs>
        <a href="?view=grid" class="${view === "grid" ? "-active" : ""}">Grid</a>
        <a href="?view=list" class="${view === "list" ? "-active" : ""}">List</a>
      </nav>
      <form method=get>
        <input type=hidden name=view value="${view}">
        <input type=search name=q value="${ctx.req.query.q ?? ""}" placeholder="${t`Search media`}…">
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
    <div class=-body>${content}</div>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM file WHERE size > 0`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`media files`}</div>`;
}

export const cms = { node: { render } };

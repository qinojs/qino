// CMS editmode entry point: hover button on <video> + edit button in CMS media list.
// Opens the isolated /cms.video_editor?file=<id> route inside a fullscreen overlay dialog.
import { ctx } from "@qino/pub/qino.js";

const DBFILE = /dbFile\/(\d+)\//;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv|ogg)(\?|$)/i;

const EDIT_SVG = '<svg style="display:block;background:#fff" width="32" height="28" viewBox="0 0 32 28"><path d="M29.996 2c.002 0 .003.002.004.004v23.992c0 .002-.002.003-.004.004H2.004C2.002 26 2 25.998 2 25.996V2.004C2 2.002 2.002 2 2.004 2h27.992zM30 0H2C.9 0 0 .9 0 2v24c0 1.1.9 2 2 2h28c1.1 0 2-.9 2-2V2c0-1.1-.9-2-2-2z"/><polygon points="12,8 23,14 12,20"/></svg>';

const cmsRoot = () => document.querySelector("qino-cms")?.shadowRoot;

function openVideoEditor(fileId) {
  const url = `${ctx.appUrl}cms.video_editor?file=${fileId}`;
  const dialog = document.createElement("dialog");
  dialog.style.cssText = "padding:0;border:0;width:100vw;height:100vh;max-width:100vw;max-height:100vh;background:#0b0d11;overflow:hidden";

  const iframe = document.createElement("iframe");
  iframe.src = url;
  iframe.style.cssText = "width:100%;height:100%;border:0;display:block";

  const onMsg = (e) => {
    if (e.origin !== location.origin) return;
    if (e.data?.type === "cms.video_editor:close") { dialog.close(); return; }
    if (e.data?.type !== "cms.video_editor:saved") return;
    const { fileId: savedId, url: nextUrl } = e.data;
    if (!savedId || !nextUrl) return;
    for (const v of document.querySelectorAll("video")) {
      const m = (v.currentSrc || v.src || "").match(DBFILE);
      if (m && Number(m[1]) === Number(savedId)) {
        v.src = nextUrl;
        v.load();
      }
    }
  };

  const cleanup = () => {
    window.removeEventListener("message", onMsg);
    dialog.remove();
  };

  dialog.addEventListener("close", cleanup);
  window.addEventListener("message", onMsg);

  dialog.append(iframe);
  document.body.append(dialog);
  dialog.showModal();
}

// ── Hover icon over page <video> elements carrying a dbFile URL ──────────────
{
  const icon = document.createElement("div");
  icon.style.cssText = "transition:opacity .3s;border-radius:.125rem;overflow:hidden;position:absolute;z-index:1998;background:#fff;cursor:pointer";
  icon.innerHTML = EDIT_SVG;
  icon.title = "Edit video";

  let hideTimeout;
  let activeFileId = 0;
  let activeEl = null;

  const setIconEl = (el, fileId = 0) => {
    icon.style.opacity = "0";
    clearTimeout(hideTimeout);
    if (el && fileId) {
      activeEl = el;
      activeFileId = fileId;
      setTimeout(() => { icon.style.opacity = "1"; });
      document.body.append(icon);
      const pos = el.getBoundingClientRect();
      icon.style.top = `${pos.top + scrollY + 2}px`;
      icon.style.left = `${pos.left + scrollX + 2}px`;
    } else {
      hideTimeout = setTimeout(() => {
        icon.remove();
        activeEl = null;
        activeFileId = 0;
      }, 300);
    }
  };

  icon.onmouseleave = () => setIconEl(null);
  icon.onclick = () => { if (activeFileId) openVideoEditor(activeFileId); };

  document.addEventListener("mouseenter", (e) => {
    const el = e.target;
    if (el?.tagName !== "VIDEO") return;
    const match = (el.currentSrc || el.src || "").match(DBFILE);
    if (match) setIconEl(el, Number(match[1]));
  }, true);

  document.addEventListener("mouseleave", (e) => {
    if (icon.contains(e.relatedTarget)) return;
    if (e.target === activeEl) setIconEl(null);
  }, true);
}

// ── Shared edit column in the CMS media list (inside qino-cms shadow DOM) ────
// Reuses the same `.-edit` <td> as cms.image_editor so every row has at most one edit column.
const editColumn = (tr) => {
  let td = tr.querySelector(":scope > .-edit");
  if (!td) {
    td = document.createElement("td");
    td.className = "-edit";
    td.style.cssText = "width:1.4em;padding-inline:0;text-align:center";
    tr.lastElementChild.before(td);
  }

  const link = tr.querySelector("a[href*='dbFile/'], video[src*='dbFile/'], img[src*='dbFile/']");
  const href = link?.getAttribute("href") || link?.getAttribute("src") || "";
  const idMatch = href.match(DBFILE) || tr.getAttribute("itemid")?.match(/(\d+)/);
  const nameText = tr.textContent || "";
  if (!idMatch || (!VIDEO_EXT.test(href) && !VIDEO_EXT.test(nameText)) || td.firstElementChild) return;

  const fileId = Number(idMatch[1]);
  td.style.cursor = "pointer";
  td.title = "Edit video";
  td.innerHTML = '<button class=u2-unstyle title="Edit video"><u2-ico icon=edit>\u270e</u2-ico></button>';
  td.onclick = () => openVideoEditor(fileId);
};

customElements.whenDefined("qino-cms").then(async () => {
  const root = cmsRoot();
  if (!root) return;
  const { SelectorObserver } = await import("@qino/u2/js/SelectorObserver/SelectorObserver.js");
  new SelectorObserver({ on: (tr) => editColumn(tr) }).observe(".-media tr[itemid]", { root });
});

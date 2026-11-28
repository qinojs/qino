import { getCtx, html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

const MEDIABUNNY_VER = "1.35.1";
const MEDIABUNNY_CDN = `https://cdn.jsdelivr.net/npm/mediabunny@${MEDIABUNNY_VER}/dist/bundles`;
const AAC_CDN = `https://cdn.jsdelivr.net/npm/@mediabunny/aac-encoder@${MEDIABUNNY_VER}/dist/bundles`;

const ico = (d: string) => html`<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8 stroke-linecap=round stroke-linejoin=round>${html.raw(d)}</svg>`;

export function editorView(fileId: number, fileName: string): string {
  const ctx = getCtx();
  const resHtml = ctx.res.html;

  u2.assets(ctx, ["css/norm/norm.css", "css/base/base.css"]);

  // Declaring the CDN sources in CSP lets uncdn proxy & cache them locally as same-origin assets.
  ctx.res.csp["script-src"][MEDIABUNNY_CDN] = true;
  ctx.res.csp["script-src"][AAC_CDN] = true;
  resHtml.importMap.set("mediabunny", `${MEDIABUNNY_CDN}/mediabunny.min.mjs`);
  resHtml.importMap.set("@mediabunny/aac-encoder", `${AAC_CDN}/mediabunny-aac-encoder.min.mjs`);

  resHtml.styles.add(ctx.req.moduleUrl + "cms.video_editor/pub/editor.css");
  resHtml.scripts.add(ctx.req.moduleUrl + "cms.video_editor/pub/editor.mjs");
  resHtml.title = `${fileName || "Video"} | Video Editor`;

  return String(html`<div id=ve-root class=ve-app data-file-id="${fileId}" data-file-name="${fileName}">
  <header class=ve-topbar>
    <div class=-brand>
      <span class=-logo>${ico('<rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10,8.5 16,12 10,15.5" fill="currentColor" stroke="none"/>')}</span>
      <strong>Video Editor</strong>
      <span class=-filename>${fileName}</span>
      <span class=-status></span>
    </div>
    <div class=-actions>
      <button type=button class=-icon data-act=undo title="Undo (Ctrl+Z)" disabled>${ico('<path d="M3 10h10a5 5 0 0 1 0 10H9"/><polyline points="7 6 3 10 7 14"/>')}</button>
      <button type=button class=-icon data-act=redo title="Redo (Ctrl+Y)" disabled>${ico('<path d="M21 10H11a5 5 0 0 0 0 10h4"/><polyline points="17 6 21 10 17 14"/>')}</button>
      <span class=-sep></span>
      <button type=button data-act=save-project title="Save project (Ctrl+S)">${ico('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>')} Save</button>
      <button type=button data-act=export-cms class=-primary title="Render & save to CMS">${ico('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>')} Export to CMS</button>
      <button type=button data-act=export-download title="Render & download MP4/WebM">${ico('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>')} Download</button>
      <button type=button class=-icon data-act=history title="Version history">${ico('<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 15"/>')}</button>
      <button type=button class=-icon data-act=open-tab title="Open in new tab">${ico('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>')}</button>
      <button type=button class=-icon data-act=close-overlay title="Close editor" hidden>${ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>')}</button>
    </div>
  </header>

  <main class=ve-workspace>
    <aside class=ve-library>
      <nav class=-lib-tabs>
        <button type=button data-tab=media class=-active title="Media">${ico('<rect x="2" y="4" width="20" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5-6 6"/>')}<span>Media</span></button>
        <button type=button data-tab=text title="Text presets">${ico('<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>')}<span>Text</span></button>
        <button type=button data-tab=transitions title="Transitions">${ico('<rect x="2" y="5" width="8" height="14" rx="1.5"/><rect x="14" y="5" width="8" height="14" rx="1.5"/><path d="M10 12h4"/>')}<span>Transitions</span></button>
        <button type=button data-tab=effects title="Color looks & effects">${ico('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor" stroke="none" opacity="0.25"/>')}<span>Effects</span></button>
      </nav>
      <div class=-lib-pane data-pane=media>
        <div class=-pane-head>
          <span>Project Media</span>
          <button type=button data-act=import-file title="Import local file">+ Import</button>
          <input type=file class=-file-input accept="video/*,audio/*,image/*" multiple hidden>
        </div>
        <div class=-dropzone>Drop video, audio or image files</div>
        <div class=-list></div>
      </div>
      <div class=-lib-pane data-pane=text hidden>
        <div class=-pane-head><span>Text Templates</span></div>
        <div class=-cards-grid data-grid=text></div>
      </div>
      <div class=-lib-pane data-pane=transitions hidden>
        <div class=-pane-head><span>Transitions</span></div>
        <p class=-pane-hint>Drag onto a cut between two clips, or click to apply to selected clip.</p>
        <div class=-cards-grid data-grid=transitions></div>
      </div>
      <div class=-lib-pane data-pane=effects hidden>
        <div class=-pane-head><span>Color Looks</span></div>
        <p class=-pane-hint>Drag onto a clip, or click to apply to selected clip.</p>
        <div class=-cards-grid data-grid=effects></div>
      </div>
    </aside>

    <section class=ve-stage>
      <div class=-canvas-wrap>
        <canvas class=-preview></canvas>
      </div>
      <div class=-transport>
        <div class=-left>
          <button type=button class=-icon data-act=goto-start title="Start (Home)">${ico('<line x1="6" y1="5" x2="6" y2="19"/><polygon points="18,5 8,12 18,19" fill="currentColor" stroke="none"/>')}</button>
          <button type=button class=-icon data-act=step-back title="Prev frame (←)">${ico('<polygon points="16,5 6,12 16,19" fill="currentColor" stroke="none"/>')}</button>
          <button type=button class="-icon -play" data-act=play-pause title="Play / Pause (Space)">${ico('<polygon points="6,4 20,12 6,20" fill="currentColor" stroke="none"/>')}</button>
          <button type=button class=-icon data-act=step-fwd title="Next frame (→)">${ico('<polygon points="8,5 18,12 8,19" fill="currentColor" stroke="none"/>')}</button>
          <button type=button class=-icon data-act=loop title="Loop playback">${ico('<polyline points="17 2 21 6 17 10"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 22 3 18 7 14"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>')}</button>
          <span class=-timecode>00:00.00 / 00:00.00</span>
          <span class=-rate-badge hidden>1×</span>
        </div>
        <div class=-right>
          <div class=-vu title="Audio output level"><div class=-vu-fill></div></div>
          <button type=button data-act=mark-in title="Set In point (I)">[I</button>
          <button type=button data-act=mark-out title="Set Out point (O)">O]</button>
          <button type=button data-act=clear-io title="Clear In/Out range" hidden>✕ I/O</button>
          <button type=button class=-icon data-act=guides title="Safe area & thirds guides">${ico('<rect x="3" y="3" width="18" height="18" rx="1"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/>')}</button>
          <select data-act=preview-scale title="Preview zoom">
            <option value=fit>Fit</option>
            <option value=0.5>50%</option>
            <option value=1>100%</option>
          </select>
          <button type=button data-act=poster title="Save current frame as PNG">Poster</button>
        </div>
      </div>
    </section>

    <aside class=ve-inspector>
      <div class=-head><span>Inspector</span></div>
      <div class=-body></div>
    </aside>
  </main>

  <section class=ve-timeline>
    <div class=-tl-toolbar>
      <div class=-left>
        <button type=button data-act=split title="Split clip at playhead (S)">${ico('<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>')} Split</button>
        <button type=button data-act=duplicate title="Duplicate clip (Ctrl+D)">${ico('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>')} Duplicate</button>
        <button type=button data-act=delete title="Delete clip (Del)">${ico('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>')} Delete</button>
        <button type=button data-act=ripple-delete title="Ripple delete (Shift+Del)">Ripple</button>
        <button type=button data-act=detach-audio title="Detach audio from selected video clip">Detach Audio</button>
        <span class=-sep></span>
        <button type=button data-act=add-vtrack title="Add video track">+ Video</button>
        <button type=button data-act=add-atrack title="Add audio track">+ Audio</button>
        <button type=button data-act=add-ttrack title="Add text track">+ Text</button>
      </div>
      <div class=-right>
        <label class=-snap><input type=checkbox data-act=snap checked> Snap</label>
        <button type=button class=-icon data-act=zoom-out title="Zoom out (-)">${ico('<line x1="5" y1="12" x2="19" y2="12"/>')}</button>
        <input type=range data-act=zoom min=15 max=260 value=70 title="Timeline zoom">
        <button type=button class=-icon data-act=zoom-in title="Zoom in (+)">${ico('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>')}</button>
        <button type=button data-act=zoom-fit title="Fit timeline">Fit</button>
      </div>
    </div>
    <div class=-tl-body></div>
  </section>

  <dialog class=ve-modal></dialog>
</div>`);
}

// Main workspace controller for /cms.video_editor?file=<id>.
import { api } from "@qino/pub/api.js";
import { hee } from "@qino/pub/html.js";

import { corners, getClipBounds } from "./compositor.mjs";
import { exportProject } from "./exporter.mjs";
import { InspectorUI } from "./inspector.mjs";
import { MediaPool } from "./media.mjs";
import { COLOR_PRESETS, evaluateTransform, fmtTime, ProjectModel, TRANSITIONS } from "./model.mjs";
import { PlaybackEngine } from "./playback.mjs";
import { TimelineUI } from "./timeline.mjs";

const PLAY_SVG = '<svg class=-ico viewBox="0 0 24 24" fill=currentColor><polygon points="6,4 20,12 6,20"/></svg>';
const PAUSE_SVG = '<svg class=-ico viewBox="0 0 24 24" fill=currentColor><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';

const TEXT_TEMPLATES = [
  { name: "Hero Title", preview: "TITLE", text: { content: "Main Title", size: 84, weight: 800, color: "#ffffff", bg: "rgba(0,0,0,0.45)", align: "center" }, transform: { x: 0, y: 0 } },
  { name: "Lower Third", preview: "Name · Role", text: { content: "Speaker Name\nProduct Designer", size: 42, weight: 600, color: "#ffffff", bg: "rgba(15,23,42,0.8)", align: "left" }, transform: { x: -320, y: 340 } },
  { name: "Caption", preview: "Subtitle line", text: { content: "Subtitle text here", size: 44, weight: 600, color: "#ffffff", bg: "rgba(0,0,0,0.7)", align: "center" }, transform: { x: 0, y: 400 } },
  { name: "Callout", preview: "NEW", text: { content: "HIGHLIGHT", size: 48, weight: 800, color: "#ffffff", bg: "#2563eb", align: "center" }, transform: { x: 360, y: -320 } },
];

const TRANSITION_CARDS = TRANSITIONS.filter((t) => t.type !== "none");

const root = document.getElementById("ve-root");
if (root) boot(root);

async function boot(el) {
  const fileId = Number(el.dataset.fileId);
  const veApi = api["cms.video_editor"];

  const statusEl = el.querySelector(".-status");
  const timeEl = el.querySelector(".-timecode");
  const rateBadge = el.querySelector(".-rate-badge");
  const vuFill = el.querySelector(".-vu-fill");
  const playBtn = el.querySelector("[data-act=play-pause]");
  const loopBtn = el.querySelector("[data-act=loop]");
  const guidesBtn = el.querySelector("[data-act=guides]");
  const clearIoBtn = el.querySelector("[data-act=clear-io]");
  const undoBtn = el.querySelector("[data-act=undo]");
  const redoBtn = el.querySelector("[data-act=redo]");
  const mediaList = el.querySelector(".-list");
  const fileInput = el.querySelector(".-file-input");
  const dropzone = el.querySelector(".-dropzone");
  const canvas = el.querySelector("canvas.-preview");
  const modal = el.querySelector("dialog.ve-modal");

  const model = new ProjectModel();
  const pool = new MediaPool();
  const playback = new PlaybackEngine(model, pool, canvas);
  const timeline = new TimelineUI(el.querySelector(".-tl-body"), {
    model,
    pool,
    playback,
    onDropMedia: (mediaId, trackId, start) => addMediaToTimeline(mediaId, trackId, start),
    onDropEffect: (clipId, fxKey) => {
      const fx = COLOR_PRESETS[fxKey];
      if (fx) model.updateClip(clipId, { color: fx.color });
    },
  });
  new InspectorUI(el.querySelector(".ve-inspector > .-body"), model, playback);

  const setStatus = (msg) => { statusEl.textContent = msg; };

  // ── Build left library tabs & asset cards (Text, Transitions, Effects) ─────
  el.querySelector(".-lib-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    const tab = btn.dataset.tab;
    for (const b of el.querySelectorAll(".-lib-tabs button")) b.classList.toggle("-active", b.dataset.tab === tab);
    for (const p of el.querySelectorAll(".-lib-pane")) p.hidden = p.dataset.pane !== tab;
  });

  const textGrid = el.querySelector("[data-grid=text]");
  for (const tpl of TEXT_TEMPLATES) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "-asset-card -text-card";
    card.innerHTML = `<span class=-card-thumb>${hee(tpl.preview)}</span><span class=-card-title>${hee(tpl.name)}</span>`;
    card.onclick = () => {
      const tr = model.tracks.find((t) => t.kind === "text") || model.addTrack("text");
      model.addClip(tr.id, { name: tpl.name, kind: "text", start: playback.time, duration: 4, text: tpl.text, transform: tpl.transform });
    };
    textGrid.append(card);
  }

  const trGrid = el.querySelector("[data-grid=transitions]");
  for (const tc of TRANSITION_CARDS) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "-asset-card";
    card.draggable = true;
    card.innerHTML = `<span class=-card-thumb style="background:${tc.grad}"></span><span class=-card-title>${hee(tc.label)}</span><span class=-card-sub>${hee(tc.desc)}</span>`;
    card.addEventListener("dragstart", (e) => e.dataTransfer.setData("application/x-ve-transition", tc.type));
    card.onclick = () => {
      const sel = model.selected;
      if (sel && sel.clip.kind !== "audio") {
        model.setCutTransition(sel.clip.id, tc.type, 0.6);
      } else {
        // Apply to first cut between adjacent video clips if nothing is selected
        for (const tr of model.tracks) {
          if (tr.kind === "video" && tr.clips.length > 1) {
            model.setCutTransition(tr.clips[1].id, tc.type, 0.6);
            break;
          }
        }
      }
    };
    trGrid.append(card);
  }

  const fxGrid = el.querySelector("[data-grid=effects]");
  for (const [key, fx] of Object.entries(COLOR_PRESETS)) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "-asset-card";
    card.draggable = true;
    card.innerHTML = `<span class=-card-thumb style="background:${fx.swatch}"></span><span class=-card-title>${hee(fx.label)}</span>`;
    card.addEventListener("dragstart", (e) => e.dataTransfer.setData("application/x-ve-effect", key));
    card.onclick = () => {
      const sel = model.selected;
      if (sel && (sel.clip.kind === "video" || sel.clip.kind === "image")) model.updateClip(sel.clip.id, { color: fx.color });
    };
    fxGrid.append(card);
  }

  // ── Load video + saved project + CMS page media ────────────────────────────
  setStatus("Loading…");
  const [info, pageMedia] = await Promise.all([
    veApi.project(fileId).get(),
    veApi.media(fileId).get().catch(() => []),
  ]);

  if (info.project?.tracks) {
    model.load(info.project);
    const byFileId = new Map(pageMedia.map((m) => [m.fileId, m]));
    byFileId.set(info.id, { fileId: info.id, name: info.name, mime: info.mime, kind: "video", url: info.url });
    for (const m of model.media) {
      const fresh = m.fileId ? byFileId.get(m.fileId) : null;
      if (fresh) m.url = fresh.url;
      if (m.url) await pool.prepare(m).catch(() => {});
    }
  } else {
    const main = model.addMedia({ fileId: info.id, name: info.name || "Video", mime: info.mime, kind: "video", url: info.url });
    await pool.prepare(main).catch(() => {});
    if (main.width && main.height) {
      model.updateSettings({ width: main.width & ~1, height: main.height & ~1 });
    }
    const vTrack = model.tracks.find((t) => t.kind === "video");
    model.addClip(vTrack.id, {
      mediaId: main.id,
      name: main.name,
      kind: "video",
      start: 0,
      duration: main.duration || 5,
      sourceDuration: main.duration || 5,
    });
    model.markSaved();
  }

  for (const pm of pageMedia) {
    const m = model.addMedia(pm);
    if (!pool.get(m.id)) pool.prepare(m).catch(() => {});
  }

  renderMediaBin();
  timeline.fitToView();
  playback.seek(0);
  setStatus("Ready");

  // Show native topbar close button when running inside the CMS iframe overlay
  if (self !== parent) el.querySelector("[data-act=close-overlay]").hidden = false;
  addEventListener("beforeunload", (e) => { if (model.dirty) e.preventDefault(); });
  addEventListener("pagehide", () => { playback.dispose(); pool.dispose(); });

  // ── Reactive UI updates + live VU meter ────────────────────────────────────
  let lastTimeStr = "";
  const updateTimecode = () => {
    const str = `${fmtTime(playback.time)} / ${fmtTime(model.duration)}`;
    if (str !== lastTimeStr) { lastTimeStr = str; timeEl.textContent = str; }
  };
  const syncMeta = () => {
    undoBtn.disabled = !model.canUndo;
    redoBtn.disabled = !model.canRedo;
    clearIoBtn.hidden = model.settings.inPoint === null && model.settings.outPoint === null;
    updateTimecode();
    playback.resync();
  };
  syncMeta();
  pool.addEventListener("ready", () => playback.scheduleRender());
  model.addEventListener("change", () => { syncMeta(); setStatus(model.dirty ? "Unsaved changes" : "Saved"); });
  model.addEventListener("select", () => playback.scheduleRender());
  model.addEventListener("saved", () => setStatus("Saved"));
  model.addEventListener("media", renderMediaBin);
  playback.addEventListener("time", () => {
    updateTimecode();
    vuFill.style.transform = `scaleX(${playback.getAudioLevel().toFixed(3)})`;
  });
  playback.addEventListener("state", (e) => {
    playBtn.innerHTML = e.detail ? PAUSE_SVG : PLAY_SVG;
    if (!e.detail) { vuFill.style.transform = "scaleX(0)"; rateBadge.hidden = true; }
  });
  addEventListener("resize", () => playback.scheduleRender());
  playback.addEventListener("rate", (e) => {
    rateBadge.hidden = e.detail === 1;
    rateBadge.textContent = `${e.detail}×`;
  });

  // ── Preview canvas direct drag & corner-handle scaling (keyframe-aware) ────
  canvas.addEventListener("pointerdown", (e) => {
    const sel = model.selected;
    if (!sel || sel.clip.kind === "audio" || sel.track.locked) return;
    const clip = sel.clip;
    const { width, height } = model.settings;
    const rect = canvas.getBoundingClientRect();
    const scaleX = width / rect.width;
    const scaleY = height / rect.height;
    const localT = Math.max(0, Math.min(clip.duration, playback.time - clip.start));
    const curTr = evaluateTransform(clip, localT);

    // Hit-test the 4 corner handles of the selection box
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    const cx = width / 2 + (curTr.x || 0);
    const cy = height / 2 + (curTr.y || 0);
    const bounds = getClipBounds(clip, width, height);
    const bw = bounds.w * (curTr.scale || 1);
    const bh = bounds.h * (curTr.scale || 1);
    const hitR = Math.max(24, width / 35);
    // the pointer in the clip's own, unrotated frame
    const turn = (curTr.rotation || 0) * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
    const lx = (px - cx) * cos + (py - cy) * sin, ly = (py - cy) * cos - (px - cx) * sin;
    const onCorner = corners(bw, bh).some(([hx, hy]) => Math.hypot(lx - hx, ly - hy) <= hitR);

    const startX = e.clientX, startY = e.clientY;
    const startDist = Math.max(20, Math.hypot(px - cx, py - cy));
    const origScale = curTr.scale || 1;
    const setProp = (prop, val) => {
      if (clip.keyframes?.[prop]?.length) model.setKeyframe(clip.id, prop, localT, val);
      else model.updateClip(clip.id, { transform: { [prop]: val } });
    };

    model.beginBatch();
    const move = (ev) => {
      if (onCorner) {
        const nx = (ev.clientX - rect.left) * scaleX;
        const ny = (ev.clientY - rect.top) * scaleY;
        const nextScale = Math.max(0.05, Math.min(4, origScale * (Math.hypot(nx - cx, ny - cy) / startDist)));
        setProp("scale", Math.round(nextScale * 100) / 100);
      } else {
        setProp("x", Math.round((curTr.x || 0) + (ev.clientX - startX) * scaleX));
        setProp("y", Math.round((curTr.y || 0) + (ev.clientY - startY) * scaleY));
      }
    };
    const up = () => {
      model.endBatch();
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  });

  // ── Media Bin & local file import ──────────────────────────────────────────
  function renderMediaBin() {
    mediaList.innerHTML = "";
    for (const m of model.media) {
      const card = document.createElement("div");
      card.className = `-media-item -kind-${m.kind}`;
      card.draggable = true;
      card.innerHTML = `
        <span class=-m-badge>${m.kind.toUpperCase()}</span>
        <span class=-m-name title="${hee(m.name)}">${hee(m.name)}</span>
        <span class=-m-dur>${m.duration ? fmtTime(m.duration) : ""}</span>
        <button type=button class=-m-add title="Add to timeline">+</button>`;
      card.addEventListener("dragstart", (e) => e.dataTransfer.setData("application/x-ve-media", m.id));
      card.querySelector(".-m-add").onclick = () => addMediaToTimeline(m.id, null, playback.time);
      card.ondblclick = () => addMediaToTimeline(m.id, null, playback.time);
      mediaList.append(card);
    }
  }

  async function importFiles(files) {
    for (const file of files) {
      const mime = file.type || "";
      const kind = mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : mime.startsWith("image/") ? "image" : "";
      if (!kind) continue;
      setStatus(`Importing ${file.name}…`);
      const m = model.addMedia({ name: file.name, mime, kind, url: "" });
      await pool.prepare(m, file);
      renderMediaBin();
    }
    setStatus("Ready");
  }

  async function addMediaToTimeline(mediaId, trackId, startTime) {
    const m = model.findMedia(mediaId);
    if (!m) return;
    if (!pool.get(m.id) && m.url) await pool.prepare(m).catch(() => {});
    const targetKind = m.kind === "audio" ? "audio" : "video";
    const tr = (trackId && model.findTrack(trackId)) || model.tracks.find((t) => t.kind === targetKind) || model.addTrack(targetKind);
    const dur = m.duration || 5;
    model.addClip(tr.id, {
      mediaId: m.id,
      name: m.name,
      kind: m.kind,
      start: startTime ?? playback.time,
      duration: dur,
      sourceDuration: dur,
    });
    playback.render();
  }

  fileInput.onchange = () => { if (fileInput.files?.length) importFiles([...fileInput.files]); fileInput.value = ""; };
  dropzone.ondragover = (e) => { e.preventDefault(); dropzone.classList.add("-over"); };
  dropzone.ondragleave = () => dropzone.classList.remove("-over");
  dropzone.ondrop = (e) => {
    e.preventDefault();
    dropzone.classList.remove("-over");
    if (e.dataTransfer.files?.length) importFiles(e.dataTransfer.files);
  };

  function splitAtPlayhead() {
    const target = model.clipAtTime(playback.time);
    if (target) model.splitClip(target.clip.id, playback.time);
  }

  // ── Toolbar & Transport actions ────────────────────────────────────────────
  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    switch (act) {
      case "undo": model.undo(); break;
      case "redo": model.redo(); break;
      case "play-pause": playback.toggle(); break;
      case "goto-start": playback.seek(model.settings.inPoint ?? 0); break;
      case "step-back": playback.step(-1); break;
      case "step-fwd": playback.step(1); break;
      case "loop": playback.setLoop(!playback.loop); loopBtn.classList.toggle("-on", playback.loop); break;
      case "guides": playback.setGuides(!playback.guides); guidesBtn.classList.toggle("-on", playback.guides); break;
      case "mark-in": model.updateSettings({ inPoint: playback.time }); break;
      case "mark-out": model.updateSettings({ outPoint: playback.time }); break;
      case "clear-io": model.updateSettings({ inPoint: null, outPoint: null }); break;
      case "import-file": fileInput.click(); break;
      case "split": splitAtPlayhead(); break;
      case "duplicate": if (model.selectedClipId) model.duplicateClip(model.selectedClipId); break;
      case "delete": if (model.selectedClipId) model.deleteClip(model.selectedClipId, false); break;
      case "ripple-delete": if (model.selectedClipId) model.deleteClip(model.selectedClipId, true); break;
      case "detach-audio": if (model.selectedClipId) model.detachAudio(model.selectedClipId); break;
      case "add-vtrack": model.addTrack("video"); break;
      case "add-atrack": model.addTrack("audio"); break;
      case "add-ttrack": model.addTrack("text"); break;
      case "zoom-in": timeline.setZoom(timeline.pxPerSec * 1.25); syncZoomSlider(); break;
      case "zoom-out": timeline.setZoom(timeline.pxPerSec * 0.8); syncZoomSlider(); break;
      case "zoom-fit": timeline.fitToView(); syncZoomSlider(); break;
      case "poster": savePosterFrame(); break;
      case "save-project": saveProject(); break;
      case "export-cms": openExportDialog("cms"); break;
      case "export-download": openExportDialog("download"); break;
      case "history": openHistoryDialog(); break;
      case "open-tab": open(location.href, "_blank"); break;
      case "close-overlay": parent?.postMessage({ type: "cms.video_editor:close" }, location.origin); break;
    }
  });

  const zoomSlider = el.querySelector("[data-act=zoom]");
  const syncZoomSlider = () => { zoomSlider.value = Math.round(timeline.pxPerSec); };
  zoomSlider.oninput = () => timeline.setZoom(Number(zoomSlider.value));
  el.querySelector("[data-act=snap]").onchange = (e) => timeline.setSnap(e.target.checked);
  el.querySelector("[data-act=preview-scale]").onchange = (e) => {
    const v = e.target.value;
    canvas.style.maxWidth = v === "fit" ? "100%" : "none";
    canvas.style.maxHeight = v === "fit" ? "100%" : "none";
    canvas.style.width = v === "fit" ? "" : `${model.settings.width * Number(v)}px`;
  };

  // ── Keyboard shortcuts (incl. J/K/L shuttle & I/O markers) ─────────────────
  addEventListener("keydown", (e) => {
    if (e.target.matches("input, textarea, select")) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.code === "Space") { e.preventDefault(); playback.toggle(); }
    else if (key === "k" && !mod) { e.preventDefault(); playback.pause(); }
    else if (key === "l" && !mod) { e.preventDefault(); playback.playing ? playback.setRate(Math.min(4, playback.rate > 0 ? playback.rate * 2 : 1)) : playback.play(1); }
    else if (key === "j" && !mod) { e.preventDefault(); playback.playing ? playback.setRate(Math.max(-4, playback.rate < 0 ? playback.rate * 2 : -1)) : playback.play(-1); }
    else if (key === "i" && !mod) { model.updateSettings({ inPoint: playback.time }); }
    else if (key === "o" && !mod) { model.updateSettings({ outPoint: playback.time }); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); playback.step(e.shiftKey ? -10 : -1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); playback.step(e.shiftKey ? 10 : 1); }
    else if (e.key === "Home") { e.preventDefault(); playback.seek(model.settings.inPoint ?? 0); }
    else if (key === "s" && !mod) { splitAtPlayhead(); }
    else if (mod && key === "s") { e.preventDefault(); saveProject(); }
    else if (mod && key === "z" && !e.shiftKey) { e.preventDefault(); model.undo(); }
    else if ((mod && key === "y") || (mod && e.shiftKey && key === "z")) { e.preventDefault(); model.redo(); }
    else if (mod && key === "d") { e.preventDefault(); if (model.selectedClipId) model.duplicateClip(model.selectedClipId); }
    else if (e.key === "Delete" || e.key === "Backspace") { if (model.selectedClipId) model.deleteClip(model.selectedClipId, e.shiftKey); }
    else if (e.key === "+" || e.key === "=") { timeline.setZoom(timeline.pxPerSec * 1.2); syncZoomSlider(); }
    else if (e.key === "-") { timeline.setZoom(timeline.pxPerSec * 0.8); syncZoomSlider(); }
  });

  // ── Save Project JSON ──────────────────────────────────────────────────────
  async function saveProject() {
    setStatus("Saving project…");
    try {
      await veApi.project(fileId).put({ project: model.toJSON() });
      model.markSaved();
    } catch (e) { setStatus(`Not saved: ${e?.message || e}`); }
  }

  function savePosterFrame() {
    const prevGuides = playback.guides;
    const prevSel = model.selectedClipId;
    if (prevGuides) playback.setGuides(false);
    if (prevSel) model.selectClip(null);
    playback.render();
    canvas.toBlob((blob) => {
      if (prevSel) model.selectClip(prevSel);
      if (prevGuides) playback.setGuides(true);
      if (!blob) return;
      downloadBlob(blob, `${(info.name || "poster").replace(/\.[^.]+$/, "")}-poster.png`);
    }, "image/png");
  }

  // ── Export Dialog (CMS upload or local download) ───────────────────────────
  function openExportDialog(mode) {
    playback.pause();
    const s = model.settings;
    const hasRange = s.inPoint !== null || s.outPoint !== null;
    modal.innerHTML = `
      <form class=-exp-form>
        <h3>${mode === "cms" ? "Export & Save to CMS" : "Export & Download"}</h3>
        <label><span>Format</span>
          <select name=format>
            <option value=mp4>MP4 (H.264 + AAC)</option>
            <option value=webm>WebM (VP9 + Opus)</option>
          </select>
        </label>
        <label><span>Resolution</span>
          <select name=scale>
            <option value=1>Original (${s.width}×${s.height})</option>
            <option value=0.75>75% (${(s.width * 0.75) & ~1}×${(s.height * 0.75) & ~1})</option>
            <option value=0.5>50% (${(s.width * 0.5) & ~1}×${(s.height * 0.5) & ~1})</option>
          </select>
        </label>
        <label><span>Quality</span>
          <select name=bitrate>
            <option value=10000000>High (10 Mbps)</option>
            <option value=6000000 selected>Medium (6 Mbps)</option>
            <option value=3000000>Web / Compact (3 Mbps)</option>
          </select>
        </label>
        ${hasRange ? `<label><span>Range</span>
          <select name=range>
            <option value=io>In / Out (${fmtTime(s.inPoint ?? 0)} – ${fmtTime(s.outPoint ?? model.duration)})</option>
            <option value=full>Full Timeline (00:00.00 – ${fmtTime(model.duration)})</option>
          </select>
        </label>` : ""}
        <div class=-exp-progress hidden>
          <progress max=1 value=0></progress>
          <div class=-exp-phase></div>
        </div>
        <div class=-modal-btns>
          <button type=button data-close>Cancel</button>
          <button type=submit class=-primary>${mode === "cms" ? "Render & Save" : "Render & Download"}</button>
        </div>
      </form>`;
    modal.showModal();

    let abortCtrl = null;
    const form = modal.querySelector("form");
    const progWrap = modal.querySelector(".-exp-progress");
    const progBar = modal.querySelector("progress");
    const phaseEl = modal.querySelector(".-exp-phase");

    modal.querySelector("[data-close]").onclick = () => {
      abortCtrl?.abort();
      modal.close();
    };

    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const format = String(fd.get("format"));
      const scale = Number(fd.get("scale"));
      const bitrate = Number(fd.get("bitrate"));
      const useIO = fd.get("range") === "io";
      abortCtrl = new AbortController();
      progWrap.hidden = false;
      form.querySelector("[type=submit]").disabled = true;

      try {
        const blob = await exportProject(model.state, pool, {
          format,
          width: Math.round(s.width * scale) & ~1,
          height: Math.round(s.height * scale) & ~1,
          fps: s.fps,
          bitrate,
          startTime: useIO ? (s.inPoint ?? 0) : 0,
          endTime: useIO ? (s.outPoint ?? model.duration) : model.duration,
          signal: abortCtrl.signal,
          onProgress: ({ phase, progress }) => {
            progBar.value = progress;
            phaseEl.textContent = `${phase} (${Math.round(progress * 100)}%)`;
          },
        });

        if (mode === "download") {
          const base = (info.name || "video").replace(/\.[^.]+$/, "");
          downloadBlob(blob, `${base}.${format}`);
          modal.close();
          return;
        }

        phaseEl.textContent = "Uploading to CMS…";
        const uploadData = new FormData();
        uploadData.append("editedVideo", blob, info.name || `video.${format}`);
        const res = await fetch(`${location.pathname}?file_id=${fileId}`, { method: "POST", body: uploadData });
        if (!res.ok) throw new Error(`Upload failed (${res.status})`);
        const result = await res.json();

        await veApi.project(fileId).put({ project: model.toJSON() });
        model.markSaved();
        parent?.postMessage({ type: "cms.video_editor:saved", fileId, url: result.url }, location.origin);
        modal.close();
      } catch (err) {
        if (err?.name !== "AbortError") {
          phaseEl.textContent = `Error: ${err?.message || err}`;
          form.querySelector("[type=submit]").disabled = false;
        }
      }
    };
  }

  // ── Version History Dialog ─────────────────────────────────────────────────
  async function openHistoryDialog() {
    const rows = await veApi.history(fileId).get();
    modal.innerHTML = `
      <div class=-hist-box>
        <h3>Version History</h3>
        <div class=-hist-list>
          ${rows.length ? rows.map((r) => `
            <div class=-hist-row>
              <span>${r.time ? new Date(r.time * 1000).toLocaleString() : "—"} ${r.user ? `· ${hee(r.user)}` : ""}</span>
              <button type=button data-log="${r.log}">Restore</button>
            </div>`).join("") : "<p>No previous versions yet.</p>"}
        </div>
        <div class=-modal-btns><button type=button data-close>Close</button></div>
      </div>`;
    modal.showModal();
    modal.querySelector("[data-close]").onclick = () => modal.close();
    modal.querySelectorAll("button[data-log]").forEach((btn) => {
      btn.onclick = async () => {
        await veApi.restore(fileId).post({ log: +btn.dataset.log + 1 });
        location.reload();
      };
    });
  }
}

function downloadBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

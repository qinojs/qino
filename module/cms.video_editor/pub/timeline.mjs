// Interactive multi-track timeline with SVG controls, cut transition badges, drag-drop transitions/effects, keyframes, filmstrips & waveforms.
import { esc, TRANSITIONS } from "./model.mjs";

const HEADER_W = 180;
const TR_SHORT = Object.fromEntries(TRANSITIONS.map((t) => [t.type, t.short || t.label]));

const ICO = {
  mute: '<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>',
  muted: '<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>',
  eye: '<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>',
  lock: '<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  del: '<svg class=-ico viewBox="0 0 24 24" fill=none stroke=currentColor stroke-width=1.8><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
};

export class TimelineUI {
  #root;
  #model;
  #pool;
  #playback;
  #pxPerSec = 70;
  #snap = true;
  #scrollEl;
  #rulerCanvas;
  #playheadEl;
  #snapLineEl;
  #ioRangeEl;
  #tracksWrap;
  #onDropMedia;
  #onDropEffect;
  #onPickCutTransition;
  #renderRaf = 0;
  #dragging = false;
  #waveCache = new Map(); // cacheKey -> rendered waveform canvas
  #lastRulerKey = "";

  constructor(container, { model, pool, playback, onDropMedia, onDropEffect, onPickCutTransition }) {
    this.#root = container;
    this.#model = model;
    this.#pool = pool;
    this.#playback = playback;
    this.#onDropMedia = onDropMedia;
    this.#onDropEffect = onDropEffect;
    this.#onPickCutTransition = onPickCutTransition;
    this.#buildShell();
    this.#bindEvents();
    this.render();
  }

  get pxPerSec() { return this.#pxPerSec; }
  setSnap(v) { this.#snap = !!v; }
  setZoom(pxPerSec) {
    const next = Math.max(15, Math.min(260, pxPerSec));
    if (Math.abs(next - this.#pxPerSec) < 0.5) return;
    this.#pxPerSec = next;
    this.#scheduleRender();
  }

  fitToView() {
    const dur = Math.max(10, this.#model.duration + 2);
    const avail = Math.max(300, this.#scrollEl.clientWidth - HEADER_W - 40);
    this.setZoom(avail / dur);
  }

  #buildShell() {
    this.#root.innerHTML = `
      <div class=-tl-scroll>
        <div class=-tl-ruler-row>
          <div class=-tl-corner>Tracks</div>
          <canvas class=-tl-ruler height="26"></canvas>
        </div>
        <div class=-tl-tracks></div>
        <div class=-tl-iorange hidden></div>
        <div class=-tl-playhead><div class=-tl-head></div></div>
        <div class=-tl-snapline hidden></div>
      </div>`;
    this.#scrollEl = this.#root.querySelector(".-tl-scroll");
    this.#rulerCanvas = this.#root.querySelector(".-tl-ruler");
    this.#tracksWrap = this.#root.querySelector(".-tl-tracks");
    this.#playheadEl = this.#root.querySelector(".-tl-playhead");
    this.#snapLineEl = this.#root.querySelector(".-tl-snapline");
    this.#ioRangeEl = this.#root.querySelector(".-tl-iorange");
  }

  #scheduleRender() {
    if (this.#dragging || this.#renderRaf) return;
    this.#renderRaf = requestAnimationFrame(() => {
      this.#renderRaf = 0;
      this.render();
    });
  }

  #bindEvents() {
    this.#model.addEventListener("change", () => this.#scheduleRender());
    this.#model.addEventListener("select", () => this.#updateSelection());
    this.#playback.addEventListener("time", () => this.updatePlayhead());
    this.#pool.addEventListener("ready", () => this.#scheduleRender());

    this.#rulerCanvas.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      this.#rulerCanvas.setPointerCapture(e.pointerId);
      const scrub = (ev) => {
        const rect = this.#rulerCanvas.getBoundingClientRect();
        this.#playback.seek(Math.max(0, ev.clientX - rect.left) / this.#pxPerSec);
      };
      scrub(e);
      const up = () => {
        this.#rulerCanvas.removeEventListener("pointermove", scrub);
        this.#rulerCanvas.removeEventListener("pointerup", up);
      };
      this.#rulerCanvas.addEventListener("pointermove", scrub);
      this.#rulerCanvas.addEventListener("pointerup", up);
    });

    this.#tracksWrap.addEventListener("pointerdown", (e) => {
      if (e.target.closest(".-clip, .-track-head, .-cut-badge")) return;
      this.#model.selectClip(null);
      const lane = e.target.closest(".-track-lane");
      if (lane) {
        const rect = lane.getBoundingClientRect();
        this.#playback.seek(Math.max(0, (e.clientX - rect.left) / this.#pxPerSec));
      }
    });

    this.#scrollEl.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      this.setZoom(this.#pxPerSec * (e.deltaY < 0 ? 1.15 : 0.87));
    }, { passive: false });
  }

  #totalWidth() {
    const dur = Math.max(20, this.#model.duration + 10);
    return Math.max(this.#scrollEl.clientWidth - HEADER_W, Math.ceil(dur * this.#pxPerSec));
  }

  render() {
    const laneW = this.#totalWidth();
    this.#drawRuler(laneW);
    this.#tracksWrap.innerHTML = "";

    for (const tr of this.#model.tracks) {
      const row = document.createElement("div");
      row.className = `-track-row -kind-${tr.kind}${tr.locked ? " -locked" : ""}${tr.hidden ? " -hidden" : ""}`;
      row.dataset.trackId = tr.id;

      const head = document.createElement("div");
      head.className = "-track-head";
      head.innerHTML = `
        <div class=-tr-top>
          <span class=-tr-name title="${esc(tr.name)}">${esc(tr.name)}</span>
          <span class=-tr-btns>
            ${tr.kind !== "text" ? `<button type=button class="-icon${tr.muted ? " -on" : ""}" data-tr=mute title="Mute">${tr.muted ? ICO.muted : ICO.mute}</button>` : ""}
            ${tr.kind !== "audio" ? `<button type=button class="-icon${tr.hidden ? " -on" : ""}" data-tr=hide title="Hide">${ICO.eye}</button>` : ""}
            <button type=button class="-icon${tr.locked ? " -on" : ""}" data-tr=lock title="Lock">${ICO.lock}</button>
            <button type=button class=-icon data-tr=remove title="Remove track">${ICO.del}</button>
          </span>
        </div>
        ${tr.kind !== "text" ? `<input type=range class=-tr-vol min=0 max=1.5 step=0.05 value="${tr.volume ?? 1}" title="Track volume">` : ""}`;

      head.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tr]");
        if (!btn) return;
        const act = btn.dataset.tr;
        if (act === "mute") this.#model.updateTrack(tr.id, { muted: !tr.muted });
        else if (act === "hide") this.#model.updateTrack(tr.id, { hidden: !tr.hidden });
        else if (act === "lock") this.#model.updateTrack(tr.id, { locked: !tr.locked });
        else if (act === "remove") this.#model.removeTrack(tr.id);
      });

      const volSlider = head.querySelector(".-tr-vol");
      if (volSlider) {
        volSlider.addEventListener("pointerdown", () => this.#model.beginBatch());
        volSlider.addEventListener("pointerup", () => this.#model.endBatch());
        volSlider.addEventListener("input", () => this.#model.updateTrack(tr.id, { volume: Number(volSlider.value) }));
      }

      const lane = document.createElement("div");
      lane.className = "-track-lane";
      lane.style.width = `${laneW}px`;
      lane.dataset.trackId = tr.id;

      lane.addEventListener("dragover", (e) => {
        if (tr.locked) return;
        e.preventDefault();
        lane.classList.add("-dragover");
      });
      lane.addEventListener("dragleave", () => lane.classList.remove("-dragover"));
      lane.addEventListener("drop", (e) => {
        e.preventDefault();
        lane.classList.remove("-dragover");
        if (tr.locked) return;
        const rect = lane.getBoundingClientRect();
        const at = Math.max(0, (e.clientX - rect.left) / this.#pxPerSec);
        const mediaId = e.dataTransfer.getData("application/x-ve-media");
        if (mediaId && this.#onDropMedia) this.#onDropMedia(mediaId, tr.id, at);
      });

      for (let i = 0; i < tr.clips.length; i++) {
        const clip = tr.clips[i];
        lane.append(this.#renderClip(clip, tr));

        // Cut transition badge between adjacent visual clips
        if (tr.kind === "video" && i > 0) {
          const prev = tr.clips[i - 1];
          if (Math.abs((prev.start + prev.duration) - clip.start) < 0.08) {
            lane.append(this.#renderCutBadge(clip));
          }
        }
      }

      row.append(head, lane);
      this.#tracksWrap.append(row);
    }

    this.#updateIORange();
    this.updatePlayhead();
  }

  #renderCutBadge(clipB) {
    const trIn = clipB.transitionIn;
    const active = trIn?.type && trIn.type !== "none";
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = `-cut-badge${active ? " -active" : ""}`;
    badge.style.left = `${clipB.start * this.#pxPerSec}px`;
    badge.title = active
      ? `Transition: ${TR_SHORT[trIn.type] || trIn.type} (${trIn.duration}s) — click to edit or drop a transition here`
      : "Add transition between clips (click or drop from Transitions tab)";
    badge.textContent = active ? (TR_SHORT[trIn.type] || trIn.type) : "+";

    badge.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!active) this.#model.setCutTransition(clipB.id, "fade", 0.6);
      else this.#model.selectClip(clipB.id);
      this.#onPickCutTransition?.(clipB.id);
    });

    badge.addEventListener("dragover", (e) => {
      if (!e.dataTransfer.types.includes("application/x-ve-transition")) return;
      e.preventDefault();
      e.stopPropagation();
      badge.classList.add("-drop");
    });
    badge.addEventListener("dragleave", () => badge.classList.remove("-drop"));
    badge.addEventListener("drop", (e) => {
      const trType = e.dataTransfer.getData("application/x-ve-transition");
      if (!trType) return;
      e.preventDefault();
      e.stopPropagation();
      badge.classList.remove("-drop");
      this.#model.setCutTransition(clipB.id, trType, 0.6);
    });

    return badge;
  }

  #renderClip(clip, track) {
    const el = document.createElement("div");
    el.className = `-clip -clip-${clip.kind}${clip.id === this.#model.selectedClipId ? " -selected" : ""}`;
    el.dataset.clipId = clip.id;
    const widthPx = Math.max(12, clip.duration * this.#pxPerSec);
    el.style.left = `${clip.start * this.#pxPerSec}px`;
    el.style.width = `${widthPx}px`;

    // Accept drag-and-drop transitions or color effects directly on clips
    el.addEventListener("dragover", (e) => {
      if (track.locked) return;
      if (e.dataTransfer.types.includes("application/x-ve-transition") || e.dataTransfer.types.includes("application/x-ve-effect")) {
        e.preventDefault();
        e.stopPropagation();
        el.classList.add("-drop-target");
      }
    });
    el.addEventListener("dragleave", () => el.classList.remove("-drop-target"));
    el.addEventListener("drop", (e) => {
      el.classList.remove("-drop-target");
      if (track.locked) return;
      const trType = e.dataTransfer.getData("application/x-ve-transition");
      if (trType) {
        e.preventDefault();
        e.stopPropagation();
        this.#model.setCutTransition(clip.id, trType, 0.6);
        return;
      }
      const fxKey = e.dataTransfer.getData("application/x-ve-effect");
      if (fxKey && this.#onDropEffect) {
        e.preventDefault();
        e.stopPropagation();
        this.#onDropEffect(clip.id, fxKey);
      }
    });

    const mediaEntry = clip.mediaId ? this.#pool.get(clip.mediaId) : null;
    if (clip.kind === "video" && mediaEntry?.thumbs?.length) {
      const strip = document.createElement("div");
      strip.className = "-clip-strip";
      const srcStart = clip.offset;
      const srcEnd = clip.offset + clip.duration * (clip.speed || 1);
      // Pick frames spanning this clip's trimmed/split source window
      const inRange = mediaEntry.thumbs.filter((th) => th.time >= srcStart - 0.5 && th.time <= srcEnd + 0.5);
      const frames = inRange.length ? inRange : [mediaEntry.thumbs[0]];
      const slots = Math.max(1, Math.min(frames.length, Math.ceil(widthPx / 52)));
      for (let i = 0; i < slots; i++) {
        const th = frames[Math.min(frames.length - 1, Math.floor((i * frames.length) / slots))];
        const c = document.createElement("canvas");
        c.width = th.canvas.width;
        c.height = th.canvas.height;
        c.getContext("2d").drawImage(th.canvas, 0, 0);
        strip.append(c);
      }
      el.append(strip);
    } else if (clip.kind === "image" && mediaEntry?.image) {
      const strip = document.createElement("div");
      strip.className = "-clip-strip";
      const img = document.createElement("img");
      img.src = mediaEntry.url;
      strip.append(img);
      el.append(strip);
    }
    if ((clip.kind === "audio" || clip.kind === "video") && mediaEntry?.peaks) {
      const w = Math.max(60, Math.min(1200, Math.round(widthPx / 8) * 8));
      const h = clip.kind === "audio" ? 44 : 20;
      const key = `${clip.mediaId}:${clip.kind}:${w}:${clip.offset.toFixed(2)}:${clip.duration.toFixed(2)}:${(clip.volume ?? 1).toFixed(2)}`;
      let wf = this.#waveCache.get(key);
      if (!wf) {
        wf = document.createElement("canvas");
        wf.className = clip.kind === "audio" ? "-clip-wave -full" : "-clip-wave";
        wf.width = w;
        wf.height = h;
        drawWaveform(wf, mediaEntry.peaks, clip, mediaEntry.audioBuffer?.duration || clip.sourceDuration, clip.kind === "audio");
        if (this.#waveCache.size > 80) this.#waveCache.delete(this.#waveCache.keys().next().value);
        this.#waveCache.set(key, wf);
      }
      el.append(wf.cloneNode(false));
      el.lastChild.getContext("2d").drawImage(wf, 0, 0);
    }

    const label = document.createElement("span");
    label.className = "-clip-label";
    label.textContent = clip.kind === "text" ? (clip.text?.content || "Text") : clip.name;
    el.append(label);

    if (clip.keyframes) {
      const kfTimes = new Set();
      for (const list of Object.values(clip.keyframes)) {
        for (const k of list) kfTimes.add(Math.round(k.t * 100) / 100);
      }
      for (const kt of kfTimes) {
        const dot = document.createElement("span");
        dot.className = "-kf-dot";
        dot.style.left = `${kt * this.#pxPerSec}px`;
        dot.title = `Keyframe @ ${kt.toFixed(2)}s`;
        dot.addEventListener("pointerdown", (ev) => {
          ev.stopPropagation();
          this.#model.selectClip(clip.id);
          this.#playback.seek(clip.start + kt);
        });
        el.append(dot);
      }
    }

    const hL = document.createElement("div");
    hL.className = "-handle -left";
    const hR = document.createElement("div");
    hR.className = "-handle -right";
    el.append(hL, hR);

    el.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      this.#model.selectClip(clip.id);
      if (track.locked) return;
      const isLeft = e.target === hL;
      const isRight = e.target === hR;
      this.#startClipDrag(e, clip, track, isLeft ? "left" : isRight ? "right" : "move");
    });

    return el;
  }

  #startClipDrag(e, clip, track, mode) {
    e.preventDefault();
    const clipEl = this.#tracksWrap.querySelector(`.-clip[data-clip-id="${clip.id}"]`);
    const startX = e.clientX;
    const origStart = clip.start;
    const origEnd = clip.start + clip.duration;
    const snapSec = 8 / this.#pxPerSec;
    let curTrackId = track.id;
    this.#dragging = true;
    this.#model.beginBatch();

    const onMove = (ev) => {
      const dt = (ev.clientX - startX) / this.#pxPerSec;
      let snappedAt = null;
      if (mode === "move") {
        let next = Math.max(0, origStart + dt);
        if (this.#snap && !ev.altKey) {
          const s = this.#model.snapTime(next, this.#playback.time, clip.id, snapSec);
          if (s !== next) { next = s; snappedAt = s; }
        }
        const laneEl = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.(".-track-lane");
        const dstTrackId = laneEl?.dataset.trackId || curTrackId;
        const actualTrackId = this.#model.moveClip(clip.id, dstTrackId, next) || curTrackId;
        if (actualTrackId !== curTrackId) {
          curTrackId = actualTrackId;
          const targetLane = this.#tracksWrap.querySelector(`.-track-lane[data-track-id="${actualTrackId}"]`);
          if (targetLane && clipEl) targetLane.append(clipEl);
        }
      } else if (mode === "left") {
        let next = origStart + dt;
        if (this.#snap && !ev.altKey) {
          const s = this.#model.snapTime(next, this.#playback.time, clip.id, snapSec);
          if (s !== next) { next = s; snappedAt = s; }
        }
        this.#model.trimClip(clip.id, "left", next);
      } else {
        let next = origEnd + dt;
        if (this.#snap && !ev.altKey) {
          const s = this.#model.snapTime(next, this.#playback.time, clip.id, snapSec);
          if (s !== next) { next = s; snappedAt = s; }
        }
        this.#model.trimClip(clip.id, "right", next);
      }
      // Fast 60fps style update without rebuilding filmstrip/waveform DOM during drag
      if (clipEl) {
        clipEl.style.left = `${clip.start * this.#pxPerSec}px`;
        clipEl.style.width = `${Math.max(12, clip.duration * this.#pxPerSec)}px`;
      }
      this.#showSnapLine(snappedAt);
    };

    const onUp = () => {
      this.#dragging = false;
      this.#showSnapLine(null);
      this.#model.endBatch();
      this.render();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  #showSnapLine(timeSec) {
    if (timeSec === null) { this.#snapLineEl.hidden = true; return; }
    this.#snapLineEl.hidden = false;
    this.#snapLineEl.style.left = `${HEADER_W + timeSec * this.#pxPerSec}px`;
  }

  #updateIORange() {
    const { inPoint, outPoint } = this.#model.settings;
    if (inPoint === null && outPoint === null) { this.#ioRangeEl.hidden = true; return; }
    const start = inPoint ?? 0;
    const end = outPoint ?? this.#model.duration;
    if (end <= start) { this.#ioRangeEl.hidden = true; return; }
    this.#ioRangeEl.hidden = false;
    this.#ioRangeEl.style.left = `${HEADER_W + start * this.#pxPerSec}px`;
    this.#ioRangeEl.style.width = `${(end - start) * this.#pxPerSec}px`;
  }

  #updateSelection() {
    for (const el of this.#tracksWrap.querySelectorAll(".-clip")) {
      el.classList.toggle("-selected", el.dataset.clipId === this.#model.selectedClipId);
    }
  }

  updatePlayhead() {
    const x = HEADER_W + this.#playback.time * this.#pxPerSec;
    this.#playheadEl.style.transform = `translateX(${x}px)`;
  }

  #drawRuler(width) {
    const key = `${width}:${this.#pxPerSec.toFixed(2)}`;
    if (key === this.#lastRulerKey) return;
    this.#lastRulerKey = key;
    const c = this.#rulerCanvas;
    c.width = width;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, width, c.height);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "11px ui-monospace, monospace";

    const step = this.#pxPerSec >= 120 ? 1 : this.#pxPerSec >= 45 ? 2 : this.#pxPerSec >= 25 ? 5 : 10;
    const sub = step / 4;
    const totalSec = Math.ceil(width / this.#pxPerSec);

    ctx.strokeStyle = "#242c3c";
    for (let s = 0; s <= totalSec; s += sub) {
      const x = Math.round(s * this.#pxPerSec) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 19); ctx.lineTo(x, 26); ctx.stroke();
    }

    ctx.strokeStyle = "#475569";
    for (let s = 0; s <= totalSec; s += step) {
      const x = Math.round(s * this.#pxPerSec) + 0.5;
      ctx.beginPath(); ctx.moveTo(x, 10); ctx.lineTo(x, 26); ctx.stroke();
      ctx.fillText(fmtSec(s), x + 4, 10);
    }
  }
}

function drawWaveform(canvas, peaks, clip, totalDur, centered = false) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!centered) {
    ctx.fillStyle = "rgba(8, 12, 20, 0.55)";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.fillStyle = centered ? "rgba(52, 211, 153, 0.85)" : "rgba(125, 211, 252, 0.85)";

  const startFrac = Math.max(0, Math.min(1, clip.offset / (totalDur || 1)));
  const endFrac = Math.max(startFrac, Math.min(1, (clip.offset + clip.duration * (clip.speed || 1)) / (totalDur || 1)));
  const i0 = Math.floor(startFrac * peaks.length);
  const i1 = Math.max(i0 + 1, Math.floor(endFrac * peaks.length));
  const span = i1 - i0;
  const step = 2;

  for (let x = 0; x < w; x += step) {
    const idx = i0 + Math.floor((x / w) * span);
    const amp = Math.min(1, (peaks[Math.min(peaks.length - 1, idx)] || 0) * (clip.volume ?? 1));
    if (centered) {
      const half = Math.max(1, amp * (h * 0.46));
      ctx.fillRect(x, h / 2 - half, 1.5, half * 2);
    } else {
      const bh = Math.max(1, amp * (h - 2));
      ctx.fillRect(x, h - bh, 1.5, bh);
    }
  }
}

function fmtSec(s) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

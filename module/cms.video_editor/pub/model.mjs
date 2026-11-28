// Non-destructive multi-track video project model with keyframes, undo/redo, In/Out markers and snapping.

const MAX_HISTORY = 80;
const MIN_CLIP_DUR = 0.1;
const KF_EPS = 0.04; // seconds tolerance when matching an existing keyframe
const NESTED_CLIP_PROPS = new Set(["transform", "crop", "color", "chroma", "text", "transitionIn", "transitionOut"]);

let seq = 1;
export const uid = (prefix = "id") => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}`;
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
}

export const TRANSITIONS = [
  { type: "none", label: "None", short: "", desc: "", grad: "" },
  { type: "fade", label: "Cross Dissolve", short: "Dissolve", desc: "Smooth blend", grad: "linear-gradient(90deg,#1d4ed8 0%,#6366f1 50%,#0ea5e9 100%)" },
  { type: "dip-black", label: "Dip to Black", short: "Dip Black", desc: "Fade via black", grad: "linear-gradient(90deg,#3b82f6 0%,#000 50%,#3b82f6 100%)" },
  { type: "push-left", label: "Push Left", short: "Push L", desc: "Slide across", grad: "linear-gradient(90deg,#334155 48%,#3b82f6 52%)" },
  { type: "push-right", label: "Push Right", short: "Push R", desc: "Slide right", grad: "linear-gradient(90deg,#3b82f6 48%,#334155 52%)" },
  { type: "slide-up", label: "Slide Up", short: "Slide Up", desc: "Rise over", grad: "linear-gradient(0deg,#3b82f6 45%,#334155 55%)" },
  { type: "wipe-left", label: "Wipe Left", short: "Wipe L", desc: "Hard reveal", grad: "linear-gradient(115deg,#3b82f6 48%,#1e293b 52%)" },
  { type: "wipe-right", label: "Wipe Right", short: "Wipe R", desc: "Reverse wipe", grad: "linear-gradient(65deg,#1e293b 48%,#3b82f6 52%)" },
  { type: "zoom-in", label: "Zoom Cross", short: "Zoom", desc: "Dynamic punch", grad: "radial-gradient(circle,#60a5fa 0%,#1e3a8a 65%,#0f172a 100%)" },
];

export const COLOR_PRESETS = {
  cinematic: { label: "Cinematic", swatch: "linear-gradient(135deg,#0f172a,#1e3a5f,#d97706)", color: { brightness: 96, contrast: 118, saturation: 88, hue: -4, temperature: -8, tint: 4, sharpen: 15, blur: 0, vignette: 35 } },
  warm: { label: "Warm", swatch: "linear-gradient(135deg,#7c2d12,#ea580c,#fde047)", color: { brightness: 104, contrast: 106, saturation: 116, hue: 0, temperature: 28, tint: 4, sharpen: 5, blur: 0, vignette: 15 } },
  cool: { label: "Cool", swatch: "linear-gradient(135deg,#0f172a,#0284c7,#7dd3fc)", color: { brightness: 98, contrast: 108, saturation: 92, hue: 0, temperature: -28, tint: -4, sharpen: 5, blur: 0, vignette: 15 } },
  bw: { label: "B&W", swatch: "linear-gradient(135deg,#09090b,#52525b,#f4f4f5)", color: { brightness: 102, contrast: 125, saturation: 0, hue: 0, temperature: 0, tint: 0, sharpen: 20, blur: 0, vignette: 28 } },
  vivid: { label: "Vivid", swatch: "linear-gradient(135deg,#db2777,#7c3aed,#06b6d4)", color: { brightness: 105, contrast: 115, saturation: 145, hue: 0, temperature: 6, tint: 0, sharpen: 15, blur: 0, vignette: 0 } },
  normal: { label: "Normal", swatch: "linear-gradient(135deg,#334155,#64748b)", color: { brightness: 100, contrast: 100, saturation: 100, hue: 0, temperature: 0, tint: 0, sharpen: 0, blur: 0, vignette: 0 } },
};

export const DEFAULT_TRANSFORM = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
export const DEFAULT_CROP = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
export const DEFAULT_COLOR = () => ({ brightness: 100, contrast: 100, saturation: 100, hue: 0, temperature: 0, tint: 0, sharpen: 0, blur: 0, vignette: 0 });
export const DEFAULT_CHROMA = () => ({ enabled: false, color: "#00b140", similarity: 0.32, smoothness: 0.12 });
export const DEFAULT_TEXT = () => ({
  content: "Title",
  font: "system-ui, sans-serif",
  size: 64,
  weight: 700,
  color: "#ffffff",
  bg: "rgba(0,0,0,0.45)",
  outline: "#000000",
  outlineWidth: 0,
  align: "center",
});

const EASINGS = {
  linear: (t) => t,
  "ease-in": (t) => t * t,
  "ease-out": (t) => 1 - (1 - t) * (1 - t),
  "ease-in-out": (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};

/** Evaluate a possibly keyframed clip transform at clip-local time `localT` (seconds). */
export function evaluateTransform(clip, localT) {
  const base = clip.transform || DEFAULT_TRANSFORM();
  const kfs = clip.keyframes;
  if (!kfs) return { ...base };
  const out = { ...base };
  for (const prop of ["x", "y", "scale", "rotation", "opacity"]) {
    const list = kfs[prop];
    if (!list?.length) continue;
    if (localT <= list[0].t) { out[prop] = list[0].v; continue; }
    const last = list[list.length - 1];
    if (localT >= last.t) { out[prop] = last.v; continue; }
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i], b = list[i + 1];
      if (localT >= a.t && localT <= b.t) {
        const span = Math.max(1e-6, b.t - a.t);
        const p = (localT - a.t) / span;
        const ease = EASINGS[b.ease || "ease-in-out"] || EASINGS["ease-in-out"];
        out[prop] = a.v + (b.v - a.v) * ease(p);
        break;
      }
    }
  }
  return out;
}

function buildClip(trackKind, clipData) {
  const kind = clipData.kind ?? trackKind;
  return {
    id: uid("cl"),
    mediaId: clipData.mediaId ?? null,
    name: clipData.name ?? "Clip",
    kind,
    start: Math.max(0, clipData.start ?? 0),
    duration: Math.max(MIN_CLIP_DUR, clipData.duration ?? 5),
    offset: Math.max(0, clipData.offset ?? 0),
    sourceDuration: clipData.sourceDuration ?? clipData.duration ?? 5,
    speed: clipData.speed ?? 1,
    volume: clipData.volume ?? 1,
    fadeIn: clipData.fadeIn ?? 0,
    fadeOut: clipData.fadeOut ?? 0,
    blendMode: clipData.blendMode ?? "source-over",
    transform: { ...DEFAULT_TRANSFORM(), ...clipData.transform },
    keyframes: clipData.keyframes ?? {},
    crop: { ...DEFAULT_CROP(), ...clipData.crop },
    color: { ...DEFAULT_COLOR(), ...clipData.color },
    chroma: { ...DEFAULT_CHROMA(), ...clipData.chroma },
    transitionIn: clipData.transitionIn ?? { type: "none", duration: 0.5 },
    transitionOut: clipData.transitionOut ?? { type: "none", duration: 0.5 },
    text: kind === "text" || trackKind === "text" ? { ...DEFAULT_TEXT(), ...clipData.text } : null,
  };
}

export function createEmptyProject(settings = {}) {
  return {
    version: 1,
    settings: {
      width: settings.width ?? 1920,
      height: settings.height ?? 1080,
      fps: settings.fps ?? 30,
      background: settings.background ?? "#000000",
      inPoint: null,
      outPoint: null,
    },
    media: [],
    tracks: [
      { id: uid("tr"), name: "Text 1", kind: "text", muted: false, hidden: false, locked: false, volume: 1, clips: [] },
      { id: uid("tr"), name: "Video 1", kind: "video", muted: false, hidden: false, locked: false, volume: 1, clips: [] },
      { id: uid("tr"), name: "Audio 1", kind: "audio", muted: false, hidden: false, locked: false, volume: 1, clips: [] },
    ],
  };
}

export class ProjectModel extends EventTarget {
  #state = createEmptyProject();
  #undo = [];
  #redo = [];
  #selectedClipId = null;
  #dirty = false;
  #batchSnapshot = null;

  get state() { return this.#state; }
  get settings() { return this.#state.settings; }
  get media() { return this.#state.media; }
  get tracks() { return this.#state.tracks; }
  get selectedClipId() { return this.#selectedClipId; }
  get dirty() { return this.#dirty; }
  get inBatch() { return this.#batchSnapshot !== null; }
  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }

  get duration() {
    let max = 0;
    for (const tr of this.#state.tracks) {
      for (const c of tr.clips) {
        const end = c.start + c.duration;
        if (end > max) max = end;
      }
    }
    return max;
  }

  #emit(type = "change") {
    this.dispatchEvent(new CustomEvent(type, { detail: this.#state }));
  }

  #snapshot() {
    return structuredClone(this.#state);
  }

  #pushUndo(snap) {
    this.#undo.push(snap);
    if (this.#undo.length > MAX_HISTORY) this.#undo.shift();
    this.#redo.length = 0;
    this.#dirty = true;
  }

  /** Group continuous gestures (drag, trim, slider) into a single undo entry. */
  beginBatch() {
    if (!this.#batchSnapshot) this.#batchSnapshot = this.#snapshot();
  }

  endBatch() {
    if (!this.#batchSnapshot) return;
    this.#pushUndo(this.#batchSnapshot);
    this.#batchSnapshot = null;
    this.#emit("history");
  }

  mutate(fn) {
    const snap = this.#batchSnapshot ? null : this.#snapshot();
    const res = fn(this.#state);
    if (snap) this.#pushUndo(snap);
    else this.#dirty = true;
    this.#emit("change");
    return res;
  }

  load(data) {
    this.#state = data?.tracks ? structuredClone(data) : createEmptyProject();
    this.#state.settings.inPoint ??= null;
    this.#state.settings.outPoint ??= null;
    // Ensure saved projects from earlier versions carry all default clip fields
    for (const tr of this.#state.tracks) {
      for (const c of tr.clips) {
        c.transform = { ...DEFAULT_TRANSFORM(), ...c.transform };
        c.crop = { ...DEFAULT_CROP(), ...c.crop };
        c.color = { ...DEFAULT_COLOR(), ...c.color };
        c.chroma = { ...DEFAULT_CHROMA(), ...c.chroma };
        c.keyframes ||= {};
      }
    }
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#selectedClipId = null;
    this.#dirty = false;
    this.#emit("change");
  }

  markSaved() {
    this.#dirty = false;
    this.#emit("saved");
  }

  undo() {
    if (!this.#undo.length) return;
    this.#redo.push(this.#snapshot());
    this.#state = this.#undo.pop();
    if (this.#selectedClipId && !this.findClip(this.#selectedClipId)) this.#selectedClipId = null;
    this.#dirty = true;
    this.#emit("change");
  }

  redo() {
    if (!this.#redo.length) return;
    this.#undo.push(this.#snapshot());
    this.#state = this.#redo.pop();
    if (this.#selectedClipId && !this.findClip(this.#selectedClipId)) this.#selectedClipId = null;
    this.#dirty = true;
    this.#emit("change");
  }

  selectClip(clipId) {
    if (this.#selectedClipId === clipId) return;
    this.#selectedClipId = clipId;
    this.#emit("select");
  }

  findMedia(mediaId) {
    return this.#state.media.find((m) => m.id === mediaId) ?? null;
  }

  findTrack(trackId) {
    return this.#state.tracks.find((t) => t.id === trackId) ?? null;
  }

  findClip(clipId) {
    for (const track of this.#state.tracks) {
      const clip = track.clips.find((c) => c.id === clipId);
      if (clip) return { track, clip };
    }
    return null;
  }

  /** First unlocked clip spanning `time` (prefers selected clip if it spans `time`). */
  clipAtTime(time) {
    const sel = this.selected;
    if (sel && !sel.track.locked && time > sel.clip.start + MIN_CLIP_DUR && time < sel.clip.start + sel.clip.duration - MIN_CLIP_DUR) {
      return sel;
    }
    for (const track of this.#state.tracks) {
      if (track.locked) continue;
      for (const clip of track.clips) {
        if (time > clip.start + MIN_CLIP_DUR && time < clip.start + clip.duration - MIN_CLIP_DUR) {
          return { track, clip };
        }
      }
    }
    return null;
  }

  get selected() {
    return this.#selectedClipId ? this.findClip(this.#selectedClipId) : null;
  }

  addMedia(item) {
    const existing = item.fileId ? this.#state.media.find((m) => m.fileId === item.fileId) : null;
    if (existing) {
      Object.assign(existing, item, { id: existing.id });
      this.#emit("media");
      return existing;
    }
    const entry = { id: uid("m"), ...item };
    this.#state.media.push(entry);
    this.#emit("media");
    return entry;
  }

  updateSettings(patch) {
    return this.mutate((s) => {
      Object.assign(s.settings, patch);
      // Keep In/Out markers consistent: never allow outPoint < inPoint
      if (s.settings.inPoint !== null && s.settings.outPoint !== null && s.settings.outPoint <= s.settings.inPoint) {
        if ("inPoint" in patch && !("outPoint" in patch)) s.settings.outPoint = null;
        else s.settings.inPoint = null;
      }
    });
  }

  addTrack(kind = "video", name) {
    const count = this.#state.tracks.filter((t) => t.kind === kind).length + 1;
    const label = name || `${kind[0].toUpperCase() + kind.slice(1)} ${count}`;
    const track = { id: uid("tr"), name: label, kind, muted: false, hidden: false, locked: false, volume: 1, clips: [] };
    return this.mutate((s) => {
      if (kind === "text") s.tracks.unshift(track);
      else if (kind === "audio") s.tracks.push(track);
      else {
        const firstAudio = s.tracks.findIndex((t) => t.kind === "audio");
        firstAudio === -1 ? s.tracks.push(track) : s.tracks.splice(firstAudio, 0, track);
      }
      return track;
    });
  }

  removeTrack(trackId) {
    return this.mutate((s) => {
      const idx = s.tracks.findIndex((t) => t.id === trackId);
      if (idx === -1 || s.tracks.length <= 1) return;
      const [removed] = s.tracks.splice(idx, 1);
      if (removed.clips.some((c) => c.id === this.#selectedClipId)) this.#selectedClipId = null;
    });
  }

  updateTrack(trackId, patch) {
    return this.mutate((s) => {
      const tr = s.tracks.find((t) => t.id === trackId);
      if (tr) Object.assign(tr, patch);
    });
  }

  addClip(trackId, clipData) {
    return this.mutate((s) => {
      const tr = s.tracks.find((t) => t.id === trackId) ?? s.tracks[0];
      if (!tr || tr.locked) return null;
      const clip = buildClip(tr.kind, clipData);
      tr.clips.push(clip);
      tr.clips.sort((a, b) => a.start - b.start);
      this.#selectedClipId = clip.id;
      return clip;
    });
  }

  updateClip(clipId, patch) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (!c || tr.locked) continue;
        // Changing playback speed rescales the clip's timeline duration (and keyframes) proportionally
        if (patch.speed !== undefined && patch.duration === undefined && (c.kind === "video" || c.kind === "audio")) {
          const oldSpeed = c.speed || 1;
          const nextSpeed = Math.max(0.25, Math.min(4, Number(patch.speed) || 1));
          const ratio = oldSpeed / nextSpeed;
          const maxDur = (c.sourceDuration - c.offset) / nextSpeed;
          c.duration = Math.max(MIN_CLIP_DUR, Math.min(maxDur, c.duration * ratio));
          c.speed = nextSpeed;
          if (c.keyframes) {
            for (const list of Object.values(c.keyframes)) {
              for (const k of list) k.t = Math.max(0, Math.min(c.duration, k.t * ratio));
            }
          }
        }
        for (const [k, v] of Object.entries(patch)) {
          if (k === "speed" && (c.kind === "video" || c.kind === "audio")) continue;
          if (k === "duration" && (c.kind === "video" || c.kind === "audio")) {
            const maxDur = (c.sourceDuration - c.offset) / (c.speed || 1);
            c.duration = Math.max(MIN_CLIP_DUR, Math.min(maxDur, Number(v) || MIN_CLIP_DUR));
            continue;
          }
          if (NESTED_CLIP_PROPS.has(k)) {
            if (v) c[k] = { ...c[k], ...v };
          } else {
            c[k] = v;
          }
        }
        tr.clips.sort((a, b) => a.start - b.start);
        return c;
      }
      return null;
    });
  }

  /** Set or update a transform keyframe at clip-local time `localT`. */
  setKeyframe(clipId, prop, localT, value, ease = "ease-in-out") {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (!c || tr.locked) continue;
        const t = Math.max(0, Math.min(c.duration, localT));
        c.keyframes ||= {};
        const list = (c.keyframes[prop] ||= []);
        const existing = list.find((k) => Math.abs(k.t - t) < KF_EPS);
        if (existing) { existing.v = value; existing.ease = ease; }
        else { list.push({ t, v: value, ease }); list.sort((a, b) => a.t - b.t); }
        return true;
      }
      return false;
    });
  }

  /** Remove a transform keyframe near `localT`. */
  removeKeyframe(clipId, prop, localT) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (!c || tr.locked || !c.keyframes?.[prop]) continue;
        const idx = c.keyframes[prop].findIndex((k) => Math.abs(k.t - localT) < KF_EPS);
        if (idx !== -1) {
          c.keyframes[prop].splice(idx, 1);
          if (!c.keyframes[prop].length) delete c.keyframes[prop];
          return true;
        }
      }
      return false;
    });
  }

  hasKeyframeNear(clip, prop, localT) {
    return !!clip?.keyframes?.[prop]?.some((k) => Math.abs(k.t - localT) < KF_EPS);
  }

  moveClip(clipId, targetTrackId, newStart) {
    return this.mutate((s) => {
      let srcTrack = null, idx = -1;
      for (const tr of s.tracks) {
        const i = tr.clips.findIndex((c) => c.id === clipId);
        if (i !== -1) { srcTrack = tr; idx = i; break; }
      }
      if (!srcTrack || srcTrack.locked) return;
      const dstTrack = s.tracks.find((t) => t.id === targetTrackId) ?? srcTrack;
      if (dstTrack.locked) return;
      const clip = srcTrack.clips[idx];
      const compatible =
        (clip.kind === "text" && dstTrack.kind === "text") ||
        (clip.kind === "audio" && dstTrack.kind === "audio") ||
        ((clip.kind === "video" || clip.kind === "image") && dstTrack.kind === "video");
      const finalTrack = compatible ? dstTrack : srcTrack;
      if (finalTrack !== srcTrack) {
        srcTrack.clips.splice(idx, 1);
        finalTrack.clips.push(clip);
      }
      clip.start = Math.max(0, newStart);
      finalTrack.clips.sort((a, b) => a.start - b.start);
      return finalTrack.id;
    });
  }

  trimClip(clipId, edge, newTime) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const c = tr.clips.find((x) => x.id === clipId);
        if (!c || tr.locked) continue;
        const speed = c.speed || 1;
        const finite = c.kind === "video" || c.kind === "audio";
        if (edge === "left") {
          const maxStart = c.start + c.duration - MIN_CLIP_DUR;
          const minStart = finite ? Math.max(0, c.start - c.offset / speed) : 0;
          const clamped = Math.max(minStart, Math.min(maxStart, newTime));
          const delta = clamped - c.start;
          c.start = clamped;
          c.duration -= delta;
          if (finite) c.offset = Math.max(0, c.offset + delta * speed);
          if (c.keyframes) {
            for (const list of Object.values(c.keyframes)) {
              for (const k of list) k.t = Math.max(0, k.t - delta);
            }
          }
        } else {
          const maxDur = finite ? (c.sourceDuration - c.offset) / speed : 3600;
          c.duration = Math.max(MIN_CLIP_DUR, Math.min(maxDur, newTime - c.start));
        }
        tr.clips.sort((a, b) => a.start - b.start);
        return c;
      }
      return null;
    });
  }

  splitClip(clipId, atTime) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const idx = tr.clips.findIndex((c) => c.id === clipId);
        if (idx === -1 || tr.locked) continue;
        const c = tr.clips[idx];
        if (atTime <= c.start + MIN_CLIP_DUR || atTime >= c.start + c.duration - MIN_CLIP_DUR) return null;
        const leftDur = atTime - c.start;
        const rightDur = c.duration - leftDur;
        const right = structuredClone(c);
        right.id = uid("cl");
        right.start = atTime;
        right.duration = rightDur;
        right.offset = c.offset + leftDur * (c.speed || 1);
        right.fadeIn = 0;
        // Partition keyframes between left and right halves
        if (c.keyframes) {
          const leftKf = {}, rightKf = {};
          for (const [prop, list] of Object.entries(c.keyframes)) {
            const l = list.filter((k) => k.t <= leftDur);
            const r = list.filter((k) => k.t > leftDur).map((k) => ({ ...k, t: k.t - leftDur }));
            if (l.length) leftKf[prop] = l;
            if (r.length) rightKf[prop] = r;
          }
          c.keyframes = leftKf;
          right.keyframes = rightKf;
        }
        c.duration = leftDur;
        c.fadeOut = 0;
        tr.clips.splice(idx + 1, 0, right);
        this.#selectedClipId = right.id;
        return right;
      }
      return null;
    });
  }

  deleteClip(clipId, ripple = false) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        if (tr.locked) continue;
        const idx = tr.clips.findIndex((c) => c.id === clipId);
        if (idx !== -1) {
          const [removed] = tr.clips.splice(idx, 1);
          if (ripple) {
            for (const c of tr.clips) {
              if (c.start >= removed.start) c.start = Math.max(0, c.start - removed.duration);
            }
          }
          if (this.#selectedClipId === clipId) this.#selectedClipId = null;
          return true;
        }
      }
      return false;
    });
  }

  duplicateClip(clipId) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return null;
    const copy = structuredClone(found.clip);
    copy.id = uid("cl");
    copy.start = found.clip.start + found.clip.duration;
    return this.mutate((s) => {
      const tr = s.tracks.find((t) => t.id === found.track.id);
      tr.clips.push(copy);
      tr.clips.sort((a, b) => a.start - b.start);
      this.#selectedClipId = copy.id;
      return copy;
    });
  }

  /** Snap candidate time to 0, playhead, In/Out markers, or other clip edges within threshold (seconds). */
  snapTime(time, playhead, excludeClipId, thresholdSec = 0.15) {
    let best = time;
    let bestDist = thresholdSec;
    const check = (t) => {
      if (t === null || t === undefined) return;
      const d = Math.abs(t - time);
      if (d < bestDist) { bestDist = d; best = t; }
    };
    check(0);
    check(playhead);
    check(this.#state.settings.inPoint);
    check(this.#state.settings.outPoint);
    for (const tr of this.#state.tracks) {
      for (const c of tr.clips) {
        if (c.id === excludeClipId) continue;
        check(c.start);
        check(c.start + c.duration);
      }
    }
    return best;
  }

  /** Detach audio from a video clip onto an audio track (for J-cuts / L-cuts) and mute the video clip. */
  detachAudio(clipId) {
    const found = this.findClip(clipId);
    if (!found || found.clip.kind !== "video" || !found.clip.mediaId || found.track.locked) return null;
    return this.mutate((s) => {
      const vClip = s.tracks.find((t) => t.id === found.track.id)?.clips.find((c) => c.id === clipId);
      if (!vClip) return null;
      let aTrack = s.tracks.find((t) => t.kind === "audio" && !t.locked);
      if (!aTrack) {
        aTrack = { id: uid("tr"), name: `Audio ${s.tracks.filter((t) => t.kind === "audio").length + 1}`, kind: "audio", muted: false, hidden: false, locked: false, volume: 1, clips: [] };
        s.tracks.push(aTrack);
      }
      const aClip = buildClip("audio", {
        mediaId: vClip.mediaId,
        name: `${vClip.name} (Audio)`,
        kind: "audio",
        start: vClip.start,
        duration: vClip.duration,
        offset: vClip.offset,
        sourceDuration: vClip.sourceDuration,
        speed: vClip.speed,
        volume: vClip.volume || 1,
        fadeIn: vClip.fadeIn || 0,
        fadeOut: vClip.fadeOut || 0,
      });
      vClip.volume = 0;
      aTrack.clips.push(aClip);
      aTrack.clips.sort((a, b) => a.start - b.start);
      this.#selectedClipId = aClip.id;
      return aClip;
    });
  }

  /** Set a cross-transition on the cut between adjacent clips (or a clip's own transitionIn). */
  setCutTransition(clipBId, type, duration = 0.6) {
    return this.mutate((s) => {
      for (const tr of s.tracks) {
        const idx = tr.clips.findIndex((c) => c.id === clipBId);
        if (idx === -1 || tr.locked) continue;
        const clipB = tr.clips[idx];
        const prev = idx > 0 ? tr.clips[idx - 1] : null;
        const adjacent = !!(prev && Math.abs((prev.start + prev.duration) - clipB.start) < 0.08);
        const maxDur = adjacent ? Math.min(duration, prev.duration * 0.5, clipB.duration * 0.5) : Math.min(duration, clipB.duration * 0.5);
        clipB.transitionIn = { type, duration: Math.max(0.1, round2(maxDur)), cross: adjacent && type !== "none" };
        this.#selectedClipId = clipB.id;
        return clipB;
      }
      return null;
    });
  }

  /** Find the adjacent outgoing clip on the same track if `clip` has an active cross-transition at `t`. */
  getCrossOutgoing(track, clip, t) {
    const tr = clip.transitionIn;
    if (!tr?.cross || tr.type === "none" || !(tr.duration > 0)) return null;
    if (t < clip.start || t > clip.start + tr.duration) return null;
    const idx = track.clips.indexOf(clip);
    if (idx <= 0) return null;
    const prev = track.clips[idx - 1];
    if (Math.abs((prev.start + prev.duration) - clip.start) > 0.08) return null;
    return prev;
  }

  /** Serializable JSON (drops transient blob: URLs; CMS fileId assets reload cleanly). */
  toJSON() {
    const clean = structuredClone(this.#state);
    clean.media = clean.media.map((m) => ({
      id: m.id,
      fileId: m.fileId ?? null,
      name: m.name,
      mime: m.mime,
      kind: m.kind,
      url: m.url?.startsWith("blob:") ? "" : m.url,
      duration: m.duration,
      width: m.width,
      height: m.height,
      hasAudio: m.hasAudio,
      hasVideo: m.hasVideo,
    }));
    return clean;
  }
}

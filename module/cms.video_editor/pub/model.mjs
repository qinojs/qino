// Non-destructive multi-track video project model with keyframes, undo/redo, In/Out markers and snapping.

const MAX_HISTORY = 80;
const MIN_CLIP_DUR = 0.1;
const KF_EPS = 0.04; // seconds tolerance when matching an existing keyframe
const CUT_EPS = 0.08; // max gap (seconds) between two clips that still counts as a cut
const NESTED_CLIP_PROPS = new Set(["transform", "crop", "color", "chroma", "text", "transitionIn", "transitionOut"]);
const TRANSFORM_PROPS = ["x", "y", "scale", "rotation", "opacity"];

/** Track kind that hosts a clip kind. */
export const TRACK_KIND = { video: "video", image: "video", audio: "audio", text: "text" };

let seq = 1;
export const uid = (prefix = "id") => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}`;
export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
}

/** Clips with a time-based source (trim/speed limited by the source length). */
export const isTimed = (clip) => clip.kind === "video" || clip.kind === "audio";
/** True if `b` starts right where `a` ends. */
export const isAdjacent = (a, b) => !!a && Math.abs(a.start + a.duration - b.start) < CUT_EPS;

export const TRANSITIONS = [
  { type: "none", label: "None", short: "", desc: "", grad: "" },
  { type: "fade", label: "Cross Dissolve", short: "Dissolve", desc: "Smooth blend", grad: "linear-gradient(90deg,#1d4ed8 0%,#6366f1 50%,#0ea5e9 100%)" },
  { type: "zoom-blur", label: "Zoom Blur", short: "Zoom Blur", desc: "GPU radial blur", grad: "radial-gradient(circle,#93c5fd 0%,#2563eb 45%,#0f172a 100%)" },
  { type: "whip-left", label: "Whip Pan Left", short: "Whip L", desc: "GPU motion blur", grad: "linear-gradient(90deg,#0f172a 0%,#3b82f6 50%,#93c5fd 100%)" },
  { type: "whip-right", label: "Whip Pan Right", short: "Whip R", desc: "GPU motion blur", grad: "linear-gradient(90deg,#93c5fd 0%,#3b82f6 50%,#0f172a 100%)" },
  { type: "blur-dissolve", label: "Dreamy Blur", short: "Blur Fade", desc: "GPU focus blend", grad: "linear-gradient(135deg,#312e81 0%,#6366f1 50%,#38bdf8 100%)" },
  { type: "glitch", label: "Glitch Split", short: "Glitch", desc: "GPU RGB glitch", grad: "linear-gradient(90deg,#ef4444 0%,#0f172a 35%,#22c55e 65%,#3b82f6 100%)" },
  { type: "radial-wipe", label: "Radial Wipe", short: "Radial", desc: "GPU clock wipe", grad: "conic-gradient(#3b82f6 0deg 160deg,#1e293b 160deg 360deg)" },
  { type: "dip-black", label: "Dip to Black", short: "Dip Black", desc: "Fade via black", grad: "linear-gradient(90deg,#3b82f6 0%,#000 50%,#3b82f6 100%)" },
  { type: "push-left", label: "Push Left", short: "Push L", desc: "Slide across", grad: "linear-gradient(90deg,#334155 48%,#3b82f6 52%)" },
  { type: "push-right", label: "Push Right", short: "Push R", desc: "Slide right", grad: "linear-gradient(90deg,#3b82f6 48%,#334155 52%)" },
  { type: "slide-up", label: "Slide Up", short: "Slide Up", desc: "Rise over", grad: "linear-gradient(0deg,#3b82f6 45%,#334155 55%)" },
  { type: "wipe-left", label: "Wipe Left", short: "Wipe L", desc: "Hard reveal", grad: "linear-gradient(115deg,#3b82f6 48%,#1e293b 52%)" },
  { type: "wipe-right", label: "Wipe Right", short: "Wipe R", desc: "Reverse wipe", grad: "linear-gradient(65deg,#1e293b 48%,#3b82f6 52%)" },
  { type: "zoom-in", label: "Zoom Cross", short: "Zoom", desc: "Dynamic punch", grad: "radial-gradient(circle,#60a5fa 0%,#1e3a8a 65%,#0f172a 100%)" },
];

export const COLOR_PRESETS = {
  cinematic: { label: "Cinematic", swatch: "linear-gradient(135deg,#0f172a,#1e3a5f,#d97706)", color: { exposure: 0, shadows: -12, highlights: 8, brightness: 96, contrast: 118, saturation: 88, hue: -4, temperature: -8, tint: 4, sharpen: 15, blur: 0, vignette: 35 } },
  warm: { label: "Warm", swatch: "linear-gradient(135deg,#7c2d12,#ea580c,#fde047)", color: { exposure: 4, shadows: 8, highlights: 0, brightness: 104, contrast: 106, saturation: 116, hue: 0, temperature: 28, tint: 4, sharpen: 5, blur: 0, vignette: 15 } },
  cool: { label: "Cool", swatch: "linear-gradient(135deg,#0f172a,#0284c7,#7dd3fc)", color: { exposure: 0, shadows: -6, highlights: 6, brightness: 98, contrast: 108, saturation: 92, hue: 0, temperature: -28, tint: -4, sharpen: 5, blur: 0, vignette: 15 } },
  bw: { label: "B&W", swatch: "linear-gradient(135deg,#09090b,#52525b,#f4f4f5)", color: { exposure: 0, shadows: -15, highlights: 12, brightness: 102, contrast: 125, saturation: 0, hue: 0, temperature: 0, tint: 0, sharpen: 20, blur: 0, vignette: 28 } },
  vivid: { label: "Vivid", swatch: "linear-gradient(135deg,#db2777,#7c3aed,#06b6d4)", color: { exposure: 6, shadows: 10, highlights: 6, brightness: 105, contrast: 115, saturation: 145, hue: 0, temperature: 6, tint: 0, sharpen: 15, blur: 0, vignette: 0 } },
  normal: { label: "Normal", swatch: "linear-gradient(135deg,#334155,#64748b)", color: { exposure: 0, shadows: 0, highlights: 0, brightness: 100, contrast: 100, saturation: 100, hue: 0, temperature: 0, tint: 0, sharpen: 0, blur: 0, vignette: 0 } },
};

export const DEFAULT_TRANSFORM = () => ({ x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 });
export const DEFAULT_CROP = () => ({ top: 0, right: 0, bottom: 0, left: 0 });
export const DEFAULT_COLOR = () => ({ exposure: 0, shadows: 0, highlights: 0, brightness: 100, contrast: 100, saturation: 100, hue: 0, temperature: 0, tint: 0, sharpen: 0, blur: 0, vignette: 0 });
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
const NO_TRANSITION = () => ({ type: "none", duration: 0.5 });

export const EASINGS = {
  linear: (t) => t,
  "ease-in": (t) => t * t,
  "ease-out": (t) => 1 - (1 - t) * (1 - t),
  "ease-in-out": (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
};

/** Evaluate a possibly keyframed clip transform at clip-local time `localT` (seconds). */
export function evaluateTransform(clip, localT) {
  const out = { ...(clip.transform || DEFAULT_TRANSFORM()) };
  const kfs = clip.keyframes;
  if (kfs) {
    for (const prop of TRANSFORM_PROPS) if (kfs[prop]?.length) out[prop] = interpolate(kfs[prop], localT);
  }
  return out;
}

function interpolate(list, t) {
  let i = 0;
  while (i < list.length && list[i].t < t) i++;
  if (i === 0) return list[0].v;
  if (i === list.length) return list[i - 1].v;
  const a = list[i - 1], b = list[i];
  const ease = EASINGS[b.ease] || EASINGS["ease-in-out"];
  return a.v + (b.v - a.v) * ease((t - a.t) / (b.t - a.t));
}

/** End time of the last clip. */
export function projectDuration(project) {
  let max = 0;
  for (const tr of project.tracks) for (const c of tr.clips) max = Math.max(max, c.start + c.duration);
  return max;
}

/** Outgoing clip of `clip`'s active cross transition at timeline time `t`, or null. */
export function crossOutgoing(track, clip, t, idx = track.clips.indexOf(clip)) {
  const tr = clip.transitionIn;
  if (!tr?.cross || tr.type === "none" || !(tr.duration > 0) || t < clip.start || t >= clip.start + tr.duration) return null;
  const prev = track.clips[idx - 1];
  return isAdjacent(prev, clip) ? prev : null;
}

/** Visual clips at timeline time `t`, bottom track first, each with the outgoing clip (`prev`) of an active cross transition. */
export function visibleClips(project, t) {
  const out = [];
  const tracks = project.tracks;
  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.hidden || track.kind === "audio") continue;
    const clips = track.clips;
    for (let j = 0; j < clips.length; j++) {
      const clip = clips[j];
      if (t >= clip.start && t <= clip.start + clip.duration) out.push({ clip, prev: crossOutgoing(track, clip, t, j) });
    }
  }
  return out;
}

const newTrack = (kind, name) => ({ id: uid("tr"), name, kind, muted: false, hidden: false, locked: false, volume: 1, clips: [] });
const trackName = (tracks, kind) => `${kind[0].toUpperCase() + kind.slice(1)} ${tracks.filter((t) => t.kind === kind).length + 1}`;
const sortClips = (track) => track.clips.sort((a, b) => a.start - b.start);
const shiftKeyframes = (clip, fn) => {
  for (const list of Object.values(clip.keyframes || {})) for (const k of list) k.t = fn(k.t);
};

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
    transitionIn: clipData.transitionIn ?? NO_TRANSITION(),
    transitionOut: clipData.transitionOut ?? NO_TRANSITION(),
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
    tracks: [newTrack("text", "Text 1"), newTrack("video", "Video 1"), newTrack("audio", "Audio 1")],
  };
}

export class ProjectModel extends EventTarget {
  #state = createEmptyProject();
  #undo = [];
  #redo = [];
  #selectedClipId = null;
  #dirty = false;
  #batch = null;

  get state() { return this.#state; }
  get settings() { return this.#state.settings; }
  get media() { return this.#state.media; }
  get tracks() { return this.#state.tracks; }
  get selectedClipId() { return this.#selectedClipId; }
  get selected() { return this.#selectedClipId ? this.findClip(this.#selectedClipId) : null; }
  get dirty() { return this.#dirty; }
  get inBatch() { return this.#batch !== null; }
  get canUndo() { return this.#undo.length > 0; }
  get canRedo() { return this.#redo.length > 0; }
  get duration() { return projectDuration(this.#state); }

  #emit(type = "change") {
    this.dispatchEvent(new CustomEvent(type, { detail: this.#state }));
  }

  #pushUndo(snap) {
    this.#undo.push(snap);
    if (this.#undo.length > MAX_HISTORY) this.#undo.shift();
    this.#redo.length = 0;
    this.#dirty = true;
  }

  /** Group continuous gestures (drag, trim, slider) into a single undo entry. */
  beginBatch() {
    this.#batch ??= structuredClone(this.#state);
  }

  endBatch() {
    if (!this.#batch) return;
    this.#pushUndo(this.#batch);
    this.#batch = null;
    this.#emit("history");
  }

  mutate(fn) {
    const snap = this.#batch ? null : structuredClone(this.#state);
    const res = fn(this.#state);
    if (snap) this.#pushUndo(snap);
    else this.#dirty = true;
    this.#emit();
    return res;
  }

  /** Mutate a clip on an unlocked track; no-op (and no undo entry) otherwise. */
  #edit(clipId, fn) {
    const found = this.findClip(clipId);
    if (!found || found.track.locked) return null;
    return this.mutate(() => fn(found.clip, found.track));
  }

  /** Add `clip` to `track`, keep order and select it. */
  #insert(track, clip) {
    track.clips.push(clip);
    sortClips(track);
    this.#selectedClipId = clip.id;
    return clip;
  }

  load(data) {
    this.#state = data?.tracks ? structuredClone(data) : createEmptyProject();
    this.#state.settings.inPoint ??= null;
    this.#state.settings.outPoint ??= null;
    // Complete every clip with the current default fields
    for (const tr of this.#state.tracks) tr.clips = tr.clips.map((c) => ({ ...buildClip(tr.kind, c), id: c.id }));
    this.#undo.length = 0;
    this.#redo.length = 0;
    this.#selectedClipId = null;
    this.#dirty = false;
    this.#emit();
  }

  markSaved() {
    this.#dirty = false;
    this.#emit("saved");
  }

  undo() { this.#travel(this.#undo, this.#redo); }
  redo() { this.#travel(this.#redo, this.#undo); }

  #travel(from, to) {
    if (!from.length) return;
    to.push(this.#state); // replaced state is never mutated again, no clone needed
    this.#state = from.pop();
    if (this.#selectedClipId && !this.findClip(this.#selectedClipId)) this.#selectedClipId = null;
    this.#dirty = true;
    this.#emit();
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

  /** First unlocked clip spanning `time` (prefers the selected clip). */
  clipAtTime(time) {
    const inside = (track, clip) => !track.locked && time > clip.start + MIN_CLIP_DUR && time < clip.start + clip.duration - MIN_CLIP_DUR;
    const sel = this.selected;
    if (sel && inside(sel.track, sel.clip)) return sel;
    for (const track of this.#state.tracks) {
      for (const clip of track.clips) if (inside(track, clip)) return { track, clip };
    }
    return null;
  }

  addMedia(item) {
    const existing = item.fileId ? this.#state.media.find((m) => m.fileId === item.fileId) : null;
    const entry = existing ? Object.assign(existing, item, { id: existing.id }) : { id: uid("m"), ...item };
    if (!existing) this.#state.media.push(entry);
    this.#emit("media");
    return entry;
  }

  updateSettings(patch) {
    return this.mutate(({ settings }) => {
      Object.assign(settings, patch);
      // Keep In/Out markers consistent: never allow outPoint <= inPoint
      if (settings.inPoint !== null && settings.outPoint !== null && settings.outPoint <= settings.inPoint) {
        if ("inPoint" in patch && !("outPoint" in patch)) settings.outPoint = null;
        else settings.inPoint = null;
      }
    });
  }

  addTrack(kind = "video", name) {
    const tracks = this.#state.tracks;
    const track = newTrack(kind, name || trackName(tracks, kind));
    return this.mutate(() => {
      const audio = tracks.findIndex((t) => t.kind === "audio");
      if (kind === "text") tracks.unshift(track);
      else if (kind === "audio" || audio === -1) tracks.push(track);
      else tracks.splice(audio, 0, track);
      return track;
    });
  }

  removeTrack(trackId) {
    const tracks = this.#state.tracks;
    const idx = tracks.findIndex((t) => t.id === trackId);
    if (idx === -1 || tracks.length <= 1) return;
    return this.mutate(() => {
      const [removed] = tracks.splice(idx, 1);
      if (removed.clips.some((c) => c.id === this.#selectedClipId)) this.#selectedClipId = null;
    });
  }

  updateTrack(trackId, patch) {
    const track = this.findTrack(trackId);
    if (track) this.mutate(() => Object.assign(track, patch));
  }

  addClip(trackId, clipData) {
    const track = this.findTrack(trackId) ?? this.#state.tracks[0];
    if (!track || track.locked) return null;
    return this.mutate(() => this.#insert(track, buildClip(track.kind, clipData)));
  }

  updateClip(clipId, patch) {
    return this.#edit(clipId, (c, track) => {
      const timed = isTimed(c);
      const clampDur = (d) => Math.max(MIN_CLIP_DUR, Math.min((c.sourceDuration - c.offset) / (c.speed || 1), d));
      // Changing playback speed rescales the clip's timeline duration (and keyframes) proportionally
      if (timed && patch.speed !== undefined) {
        const speed = Math.max(0.25, Math.min(4, Number(patch.speed) || 1));
        const ratio = (c.speed || 1) / speed;
        c.speed = speed;
        if (patch.duration === undefined) {
          c.duration = clampDur(c.duration * ratio);
          shiftKeyframes(c, (t) => Math.max(0, Math.min(c.duration, t * ratio)));
        }
      }
      for (const [k, v] of Object.entries(patch)) {
        if (timed && k === "speed") continue;
        if (timed && k === "duration") c.duration = clampDur(Number(v) || MIN_CLIP_DUR);
        else if (!NESTED_CLIP_PROPS.has(k)) c[k] = v;
        else if (v) c[k] = { ...c[k], ...v };
      }
      sortClips(track);
      return c;
    });
  }

  /** Set or update a transform keyframe at clip-local time `localT`. */
  setKeyframe(clipId, prop, localT, value, ease = "ease-in-out") {
    return this.#edit(clipId, (c) => {
      const t = Math.max(0, Math.min(c.duration, localT));
      const list = ((c.keyframes ||= {})[prop] ||= []);
      const existing = list.find((k) => Math.abs(k.t - t) < KF_EPS);
      if (existing) Object.assign(existing, { v: value, ease });
      else {
        list.push({ t, v: value, ease });
        list.sort((a, b) => a.t - b.t);
      }
      return true;
    });
  }

  /** Remove a transform keyframe near `localT`. */
  removeKeyframe(clipId, prop, localT) {
    const list = this.findClip(clipId)?.clip.keyframes?.[prop];
    const idx = list?.findIndex((k) => Math.abs(k.t - localT) < KF_EPS) ?? -1;
    if (idx === -1) return false;
    return this.#edit(clipId, (c) => {
      list.splice(idx, 1);
      if (!list.length) delete c.keyframes[prop];
      return true;
    });
  }

  hasKeyframeNear(clip, prop, localT) {
    return !!clip?.keyframes?.[prop]?.some((k) => Math.abs(k.t - localT) < KF_EPS);
  }

  /** Move a clip in time and (if compatible and unlocked) onto another track; returns the clip's track id. */
  moveClip(clipId, targetTrackId, newStart) {
    return this.#edit(clipId, (clip, src) => {
      const dst = this.findTrack(targetTrackId);
      const track = dst && !dst.locked && dst.kind === TRACK_KIND[clip.kind] ? dst : src;
      if (track !== src) {
        src.clips.splice(src.clips.indexOf(clip), 1);
        track.clips.push(clip);
      }
      clip.start = Math.max(0, newStart);
      sortClips(track);
      return track.id;
    });
  }

  trimClip(clipId, edge, newTime) {
    return this.#edit(clipId, (c, track) => {
      const speed = c.speed || 1;
      const timed = isTimed(c);
      if (edge === "left") {
        const minStart = timed ? Math.max(0, c.start - c.offset / speed) : 0;
        const start = Math.max(minStart, Math.min(c.start + c.duration - MIN_CLIP_DUR, newTime));
        const delta = start - c.start;
        c.start = start;
        c.duration -= delta;
        if (timed) c.offset = Math.max(0, c.offset + delta * speed);
        shiftKeyframes(c, (t) => Math.max(0, t - delta));
      } else {
        const maxDur = timed ? (c.sourceDuration - c.offset) / speed : 3600;
        c.duration = Math.max(MIN_CLIP_DUR, Math.min(maxDur, newTime - c.start));
      }
      sortClips(track);
      return c;
    });
  }

  splitClip(clipId, atTime) {
    const clip = this.findClip(clipId)?.clip;
    if (!clip || atTime <= clip.start + MIN_CLIP_DUR || atTime >= clip.start + clip.duration - MIN_CLIP_DUR) return null;
    return this.#edit(clipId, (c, track) => {
      const leftDur = atTime - c.start;
      const right = {
        ...structuredClone(c),
        id: uid("cl"),
        start: atTime,
        duration: c.duration - leftDur,
        offset: c.offset + leftDur * (c.speed || 1),
        fadeIn: 0,
        transitionIn: NO_TRANSITION(),
        keyframes: {},
      };
      // Partition keyframes between left and right halves
      const left = {};
      for (const [prop, list] of Object.entries(c.keyframes || {})) {
        const l = list.filter((k) => k.t <= leftDur);
        const r = list.filter((k) => k.t > leftDur).map((k) => ({ ...k, t: k.t - leftDur }));
        if (l.length) left[prop] = l;
        if (r.length) right.keyframes[prop] = r;
      }
      Object.assign(c, { duration: leftDur, fadeOut: 0, transitionOut: NO_TRANSITION(), keyframes: left });
      track.clips.splice(track.clips.indexOf(c) + 1, 0, right);
      this.#selectedClipId = right.id;
      return right;
    });
  }

  deleteClip(clipId, ripple = false) {
    return !!this.#edit(clipId, (removed, track) => {
      track.clips.splice(track.clips.indexOf(removed), 1);
      if (ripple) {
        for (const c of track.clips) if (c.start >= removed.start) c.start = Math.max(0, c.start - removed.duration);
      }
      if (this.#selectedClipId === clipId) this.#selectedClipId = null;
      return true;
    });
  }

  duplicateClip(clipId) {
    return this.#edit(clipId, (c, track) => this.#insert(track, { ...structuredClone(c), id: uid("cl"), start: c.start + c.duration }));
  }

  /** Snap candidate time to 0, playhead, In/Out markers, or other clip edges within threshold (seconds). */
  snapTime(time, playhead, excludeClipId, thresholdSec = 0.15) {
    let best = time;
    let bestDist = thresholdSec;
    const check = (t) => {
      const d = Math.abs(t - time);
      if (t != null && d < bestDist) { bestDist = d; best = t; }
    };
    const { inPoint, outPoint } = this.#state.settings;
    for (const t of [0, playhead, inPoint, outPoint]) check(t);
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
    if (found?.clip.kind !== "video" || !found.clip.mediaId) return null;
    return this.#edit(clipId, (v) => {
      const tracks = this.#state.tracks;
      let track = tracks.find((t) => t.kind === "audio" && !t.locked);
      if (!track) tracks.push(track = newTrack("audio", trackName(tracks, "audio")));
      const { mediaId, start, duration, offset, sourceDuration, speed, fadeIn, fadeOut } = v;
      const audio = buildClip("audio", { mediaId, name: `${v.name} (Audio)`, kind: "audio", start, duration, offset, sourceDuration, speed, volume: v.volume || 1, fadeIn, fadeOut });
      v.volume = 0;
      return this.#insert(track, audio);
    });
  }

  /** Set a clip's transitionIn; on a cut between adjacent clips it becomes a cross transition. */
  setCutTransition(clipId, type, duration = 0.6) {
    return this.#edit(clipId, (c, track) => {
      const prev = track.clips[track.clips.indexOf(c) - 1];
      const adjacent = isAdjacent(prev, c);
      const max = Math.min(duration, c.duration / 2, adjacent ? prev.duration / 2 : Infinity);
      c.transitionIn = { type, duration: Math.max(0.1, round2(max)), cross: adjacent && type !== "none" };
      this.#selectedClipId = c.id;
      return c;
    });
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

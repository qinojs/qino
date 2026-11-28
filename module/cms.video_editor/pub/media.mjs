// Media asset loader backed by MediaBunny (via uncdn) + Web Audio waveform peaks + per-clip video pool.

let mbPromise = null;
export function loadMediaBunny() {
  return (mbPromise ??= import("mediabunny"));
}

const MAX_LRU_FRAMES = 300; // ~10s of 30fps frames cached as GPU ImageBitmaps

export class MediaPool extends EventTarget {
  #entries = new Map();     // mediaId -> metadata, audioBuffer, peaks, thumbs, mbInput, scrubSink, url
  #clipVideos = new Map();  // clipId -> dedicated HTMLVideoElement (allows simultaneous PiP of same asset)
  #frameCache = new Map();  // `${mediaId}:${frameIdx}` -> ImageBitmap (LRU)
  #scrubInFlight = new Map(); // mediaId -> { busy, pending, latestT }
  #audioCtx = null;

  get audioCtx() {
    return (this.#audioCtx ??= new (globalThis.AudioContext || globalThis.webkitAudioContext)());
  }

  get(mediaId) {
    return this.#entries.get(mediaId) ?? null;
  }

  hasScrubSink(mediaId) {
    return !!this.#entries.get(mediaId)?.scrubSink;
  }

  /** Store a decoded <video> frame in the LRU cache via 2D drawImage (preserves MP4 rotation metadata in Firefox!). */
  cacheVideoFrame(mediaId, srcTime, fps, videoEl) {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) return;
    const key = `${mediaId}:${Math.max(0, Math.round(srcTime * (fps || 30)))}`;
    if (this.#frameCache.has(key)) return;
    const scale = Math.min(1, 720 / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(2, Math.round(videoEl.videoWidth * scale));
    c.height = Math.max(2, Math.round(videoEl.videoHeight * scale));
    c.getContext("2d", { alpha: false }).drawImage(videoEl, 0, 0, c.width, c.height);
    this.#cacheFrame(key, c);
  }

  /** Frame-accurate WebCodecs-decoded frame from LRU cache, or nearest cached frame while decoding. */
  getScrubFrame(mediaId, srcTime, fps, onDecoded) {
    const rate = fps || 30;
    const frameIdx = Math.max(0, Math.round(srcTime * rate));
    const key = `${mediaId}:${frameIdx}`;
    const hit = this.#frameCache.get(key);
    if (hit) {
      this.#frameCache.delete(key);
      this.#frameCache.set(key, hit);
      // Proactive lookahead: prefetch next window before we hit the edge of the cache
      if (this.hasScrubSink(mediaId) && !this.#frameCache.has(`${mediaId}:${frameIdx + Math.round(rate * 0.5)}`)) {
        this.#requestScrubWindow(mediaId, srcTime + 0.5, rate, onDecoded);
      }
      return { source: hit, exact: true, distSec: 0 };
    }

    // Trigger sequential GOP-window decode if WebCodecs scrubSink is available
    if (this.hasScrubSink(mediaId)) this.#requestScrubWindow(mediaId, srcTime, rate, onDecoded);

    // Return closest already-cached high-res frame or filmstrip frame immediately (0ms, zero black flash)
    let best = null, bestDist = Infinity;
    const prefix = `${mediaId}:`;
    for (const [k, bmp] of this.#frameCache) {
      if (!k.startsWith(prefix)) continue;
      const d = Math.abs(Number(k.slice(prefix.length)) - frameIdx) / rate;
      if (d < bestDist) { bestDist = d; best = bmp; }
    }
    const thumb = this.getNearestThumbInfo(mediaId, srcTime);
    if (thumb && thumb.dist < bestDist) return { source: thumb.canvas, exact: false, distSec: thumb.dist };
    return best ? { source: best, exact: false, distSec: bestDist } : null;
  }

  #cacheFrame(key, bmp) {
    if (this.#frameCache.has(key)) {
      this.#frameCache.get(key)?.close?.();
      this.#frameCache.delete(key);
    }
    this.#frameCache.set(key, bmp);
    if (this.#frameCache.size > MAX_LRU_FRAMES) {
      const oldestKey = this.#frameCache.keys().next().value;
      this.#frameCache.get(oldestKey)?.close?.();
      this.#frameCache.delete(oldestKey);
    }
  }

  #requestScrubWindow(mediaId, targetT, rate, onDecoded) {
    const entry = this.#entries.get(mediaId);
    if (!entry?.scrubSink) return;
    let state = this.#scrubInFlight.get(mediaId);
    if (!state) { state = { busy: false, pending: null, winStart: -1, winEnd: -1, latestT: targetT, dir: 1 }; this.#scrubInFlight.set(mediaId, state); }
    if (Math.abs(targetT - state.latestT) > 0.005) state.dir = targetT >= state.latestT ? 1 : -1;
    state.latestT = targetT;

    // If the currently running window already covers targetT with >0.35s headroom, let it run
    const nearEdge = state.dir >= 0 ? targetT > state.winEnd - 0.45 : targetT < state.winStart + 0.45;
    if (state.busy && targetT >= state.winStart && targetT <= state.winEnd && !nearEdge) return;
    state.pending = { t: targetT, dir: state.dir, rate, onDecoded };
    if (state.busy) return;

    const pump = async () => {
      state.busy = true;
      try {
        while (state.pending) {
          const job = state.pending;
          state.pending = null;
          // Start right at the playhead in scrub direction so the very first yielded frame hits targetT immediately!
          const winStart = job.dir >= 0 ? Math.max(0, job.t - 0.05) : Math.max(0, job.t - 1.8);
          const winEnd = job.dir >= 0 ? job.t + 2.2 : job.t + 0.1;
          state.winStart = winStart;
          state.winEnd = winEnd;

          const iter = entry.scrubSink.canvases(winStart, winEnd);
          try {
            for await (const wrapped of iter) {
              // Abort immediately only if user jumped completely outside this window
              if (state.pending && (state.latestT < winStart - 0.05 || state.latestT > winEnd + 0.05)) break;
              if (!wrapped?.canvas) continue;
              const idx = Math.max(0, Math.round(wrapped.timestamp * job.rate));
              const key = `${mediaId}:${idx}`;
              if (!this.#frameCache.has(key)) {
                const bmp = await createImageBitmap(wrapped.canvas).catch(() => null);
                if (bmp) this.#cacheFrame(key, bmp);
              }
              if (Math.abs(wrapped.timestamp - state.latestT) <= 2 / job.rate) job.onDecoded?.();
            }
          } finally {
            await iter.return?.().catch(() => {});
          }
          job.onDecoded?.();
        }
      } finally {
        state.busy = false;
        state.winStart = -1;
        state.winEnd = -1;
      }
    };
    pump();
  }

  /** Nearest cached filmstrip frame + time distance for instant zero-flicker preview. */
  getNearestThumbInfo(mediaId, srcTime) {
    const thumbs = this.#entries.get(mediaId)?.thumbs;
    if (!thumbs?.length) return null;
    let best = thumbs[0];
    let bestDist = Math.abs(best.time - srcTime);
    for (let i = 1; i < thumbs.length; i++) {
      const d = Math.abs(thumbs[i].time - srcTime);
      if (d < bestDist) { bestDist = d; best = thumbs[i]; }
    }
    return { canvas: best.canvas, dist: bestDist };
  }

  getNearestThumb(mediaId, srcTime) {
    return this.getNearestThumbInfo(mediaId, srcTime)?.canvas ?? null;
  }

  /** Probe metadata (duration, dimensions, audio) and register runtime handles for an asset. */
  async prepare(mediaItem, blob = null) {
    if (this.#entries.has(mediaItem.id)) return this.#entries.get(mediaItem.id);
    const url = blob ? URL.createObjectURL(blob) : mediaItem.url;
    const entry = {
      id: mediaItem.id,
      kind: mediaItem.kind,
      url,
      blob,
      video: null,
      image: null,
      audioBuffer: null,
      peaks: null,
      thumbs: [],
      mbInput: null,
    };
    this.#entries.set(mediaItem.id, entry);

    if (mediaItem.kind === "image") {
      const img = await loadImage(url);
      entry.image = img;
      mediaItem.width = img.naturalWidth;
      mediaItem.height = img.naturalHeight;
      mediaItem.duration = mediaItem.duration || 5;
      mediaItem.hasVideo = true;
      mediaItem.hasAudio = false;
      this.dispatchEvent(new CustomEvent("ready", { detail: { mediaId: mediaItem.id, what: "image" } }));
      return entry;
    }

    if (mediaItem.kind === "video") {
      const probed = await this.#probeWithMediaBunny(entry, mediaItem).catch(() => false);
      const vid = await loadVideoElement(url);
      entry.video = vid;
      if (!probed) {
        mediaItem.duration = Number.isFinite(vid.duration) ? vid.duration : 5;
        mediaItem.width = vid.videoWidth || 1920;
        mediaItem.height = vid.videoHeight || 1080;
        mediaItem.hasVideo = true;
        mediaItem.hasAudio = true;
      }
      if (mediaItem.hasAudio !== false) {
        this.#decodeAudio(entry, url).then(() => {
          this.dispatchEvent(new CustomEvent("ready", { detail: { mediaId: mediaItem.id, what: "audio" } }));
        }).catch(() => {});
      }
      this.#buildThumbs(entry, mediaItem).then(() => {
        this.dispatchEvent(new CustomEvent("ready", { detail: { mediaId: mediaItem.id, what: "thumbs" } }));
      }).catch(() => {});
      return entry;
    }

    if (mediaItem.kind === "audio") {
      await this.#decodeAudio(entry, url);
      mediaItem.duration = entry.audioBuffer?.duration || 5;
      mediaItem.hasAudio = true;
      mediaItem.hasVideo = false;
      this.dispatchEvent(new CustomEvent("ready", { detail: { mediaId: mediaItem.id, what: "audio" } }));
      return entry;
    }

    return entry;
  }

  /** Dedicated <video> element per clip so overlapping clips of the same asset play independently (PiP). */
  getClipVideo(clipId, mediaId) {
    const entry = this.#entries.get(mediaId);
    if (!entry || entry.kind !== "video") return null;
    if (this.#clipVideos.has(clipId)) return this.#clipVideos.get(clipId);
    if (entry.video && ![...this.#clipVideos.values()].includes(entry.video)) {
      this.#clipVideos.set(clipId, entry.video);
      return entry.video;
    }
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = entry.url;
    this.#clipVideos.set(clipId, v);
    return v;
  }

  allClipVideos() {
    return this.#clipVideos.entries();
  }

  async #probeWithMediaBunny(entry, mediaItem) {
    const mb = await loadMediaBunny();
    const source = entry.blob ? new mb.BlobSource(entry.blob) : new mb.UrlSource(entry.url);
    const input = new mb.Input({ source, formats: mb.ALL_FORMATS });
    entry.mbInput = input;
    const duration = await input.computeDuration();
    const vTrack = await input.getPrimaryVideoTrack();
    const aTrack = await input.getPrimaryAudioTrack();
    mediaItem.duration = Number.isFinite(duration) && duration > 0 ? duration : 5;
    if (vTrack) {
      mediaItem.width = vTrack.displayWidth || vTrack.codedWidth || 1920;
      mediaItem.height = vTrack.displayHeight || vTrack.codedHeight || 1080;
      mediaItem.hasVideo = true;
      // Dedicated WebCodecs preview sink (capped to 720px wide) for ultra-fast GOP-window scrubbing
      if (await vTrack.canDecode().catch(() => false)) {
        entry.scrubSink = new mb.CanvasSink(vTrack, { width: Math.min(720, mediaItem.width), fit: "contain" });
      }
    }
    mediaItem.hasAudio = !!aTrack;
    return true;
  }

  async #decodeAudio(entry, url) {
    const buf = entry.blob ? await entry.blob.arrayBuffer() : await (await fetch(url)).arrayBuffer();
    // OfflineAudioContext decodes reliably even before a user gesture unlocks AudioContext.
    const decoder = new OfflineAudioContext(2, 1, 48000);
    const audioBuffer = await decoder.decodeAudioData(buf.slice(0));
    entry.audioBuffer = audioBuffer;
    entry.peaks = computePeaks(audioBuffer, 400);
  }

  async #buildThumbs(entry, mediaItem) {
    const dur = Math.max(0.2, mediaItem.duration || 5);
    const count = Math.min(28, Math.max(10, Math.ceil(dur * 3)));
    const mb = await loadMediaBunny().catch(() => null);
    if (mb && entry.mbInput) {
      const vTrack = await entry.mbInput.getPrimaryVideoTrack();
      if (vTrack && await vTrack.canDecode()) {
        const sink = new mb.CanvasSink(vTrack, { width: 160, fit: "contain" });
        for (let i = 0; i < count; i++) {
          const ts = Math.min(dur - 0.04, (dur * i) / count);
          const wrapped = await sink.getCanvas(Math.max(0, ts)).catch(() => null);
          if (wrapped?.canvas) {
            // Snapshot out of MediaBunny's pooled canvas so each thumbnail keeps its own frame
            const copy = document.createElement("canvas");
            copy.width = wrapped.canvas.width;
            copy.height = wrapped.canvas.height;
            copy.getContext("2d").drawImage(wrapped.canvas, 0, 0);
            entry.thumbs.push({ time: ts, canvas: copy });
          }
        }
        if (entry.thumbs.length) return;
      }
    }
    // Fallback via hidden <video> element if MediaBunny CanvasSink is unavailable
    await this.#buildThumbsFallback(entry, dur, Math.min(12, count));
  }

  async #buildThumbsFallback(entry, dur, count) {
    const v = await loadVideoElement(entry.url).catch(() => null);
    if (!v || !v.videoWidth) return;
    const w = 160;
    const h = Math.max(1, Math.round((v.videoHeight / v.videoWidth) * w));
    for (let i = 0; i < count; i++) {
      const ts = Math.min(dur - 0.04, (dur * i) / count);
      await seekVideo(v, Math.max(0, ts));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(v, 0, 0, w, h);
      entry.thumbs.push({ time: ts, canvas: c });
    }
  }

  /** Frame-accurate CanvasSink for offline WebCodecs export (one sink per export). */
  async createExportSink(mediaId, maxWidth) {
    const entry = this.#entries.get(mediaId);
    if (!entry || entry.kind !== "video") return null;
    const mb = await loadMediaBunny();
    if (!entry.mbInput) {
      const source = entry.blob ? new mb.BlobSource(entry.blob) : new mb.UrlSource(entry.url);
      entry.mbInput = new mb.Input({ source, formats: mb.ALL_FORMATS });
    }
    const vTrack = await entry.mbInput.getPrimaryVideoTrack();
    if (!vTrack || !await vTrack.canDecode()) return null;
    return new mb.CanvasSink(vTrack, { width: maxWidth, fit: "contain" });
  }

  getPreviewSource(clip) {
    const entry = this.#entries.get(clip.mediaId);
    if (!entry) return null;
    if (entry.kind === "image") return entry.image;
    if (entry.kind === "video") return this.getClipVideo(clip.id, clip.mediaId);
    return null;
  }

  dispose() {
    for (const v of this.#clipVideos.values()) v.pause();
    this.#clipVideos.clear();
    for (const bmp of this.#frameCache.values()) bmp?.close?.();
    this.#frameCache.clear();
    this.#scrubInFlight.clear();
    for (const e of this.#entries.values()) {
      if (e.blob && e.url?.startsWith("blob:")) URL.revokeObjectURL(e.url);
      e.mbInput?.dispose?.();
    }
    this.#entries.clear();
  }
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function loadVideoElement(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.onloadeddata = () => resolve(v);
    v.onerror = reject;
    v.src = url;
  });
}

function seekVideo(v, ts) {
  return new Promise((resolve) => {
    const done = () => { v.removeEventListener("seeked", done); resolve(); };
    v.addEventListener("seeked", done, { once: true });
    v.currentTime = ts;
  });
}

function computePeaks(audioBuffer, buckets) {
  const ch = audioBuffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch.length / buckets));
  const peaks = new Float32Array(buckets);
  for (let i = 0; i < buckets; i++) {
    let max = 0;
    const start = i * step;
    const end = Math.min(ch.length, start + step);
    for (let j = start; j < end; j++) {
      const a = Math.abs(ch[j]);
      if (a > max) max = a;
    }
    peaks[i] = max;
  }
  return peaks;
}

// Real-time playback clock, per-clip video sync, Web Audio multi-track mixer & live VU meter.
import { renderFrame } from "./compositor.mjs";
import { crossOutgoing } from "./model.mjs";

export class PlaybackEngine extends EventTarget {
  #model;
  #pool;
  #canvas;
  #ctx;
  #time = 0;
  #playing = false;
  #loop = false;
  #guides = false;
  #rate = 1;
  #raf = 0;
  #renderRaf = 0;
  #anchorPerf = 0;
  #anchorTime = 0;
  #audioNodes = [];
  #analyser = null;
  #meterBuf = null;

  constructor(model, pool, canvas) {
    super();
    this.#model = model;
    this.#pool = pool;
    this.#canvas = canvas;
    this.#ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  }

  get time() { return this.#time; }
  get playing() { return this.#playing; }
  get loop() { return this.#loop; }
  get guides() { return this.#guides; }
  get rate() { return this.#rate; }

  setLoop(v) { this.#loop = !!v; }
  setGuides(v) { this.#guides = !!v; this.render(); }
  setRate(r) {
    const next = Math.max(-4, Math.min(4, r || 1));
    if (next === this.#rate) return;
    this.#rate = next;
    if (this.#playing) {
      this.#anchorPerf = performance.now();
      this.#anchorTime = this.#time;
      this.#stopAudio();
      if (this.#rate > 0) this.#startAudio(this.#time);
    }
    this.dispatchEvent(new CustomEvent("rate", { detail: this.#rate }));
  }

  /** Instantaneous RMS audio level (0..1) for live VU meter. */
  getAudioLevel() {
    if (!this.#playing || !this.#analyser || !this.#meterBuf) return 0;
    this.#analyser.getFloatTimeDomainData(this.#meterBuf);
    let sum = 0;
    for (let i = 0; i < this.#meterBuf.length; i++) sum += this.#meterBuf[i] * this.#meterBuf[i];
    return Math.min(1, Math.sqrt(sum / this.#meterBuf.length) * 3.2);
  }

  seek(t) {
    const dur = Math.max(0, this.#model.duration);
    this.#time = Math.max(0, Math.min(dur || 0, t));
    if (this.#playing) {
      this.#stopAudio();
      this.#anchorPerf = performance.now();
      this.#anchorTime = this.#time;
      if (this.#rate > 0) this.#startAudio(this.#time);
    }
    this.#syncVideos(this.#time, this.#playing);
    this.render();
    this.dispatchEvent(new CustomEvent("time", { detail: this.#time }));
  }

  step(frames = 1) {
    this.pause();
    const fps = this.#model.settings.fps || 30;
    this.seek(this.#time + frames / fps);
  }

  resync() {
    if (!this.#playing) { this.render(); return; }
    this.#anchorPerf = performance.now();
    this.#anchorTime = this.#time;
    this.#stopAudio();
    if (this.#rate > 0) this.#startAudio(this.#time);
    this.#syncVideos(this.#time, true);
    this.render();
  }

  toggle() {
    this.#playing ? this.pause() : this.play();
  }

  play(rate = 1) {
    this.#rate = rate;
    const dur = this.#model.duration;
    if (dur <= 0) return;
    const { inPoint, outPoint } = this.#model.settings;
    const startBound = inPoint ?? 0;
    const endBound = outPoint ?? dur;
    if (this.#rate > 0 && this.#time >= endBound - 0.02) this.#time = startBound;
    if (this.#rate < 0 && this.#time <= startBound + 0.02) this.#time = endBound;

    this.#playing = true;
    this.#anchorPerf = performance.now();
    this.#anchorTime = this.#time;
    this.#pool.audioCtx.resume?.().catch(() => {});
    if (this.#rate > 0) this.#startAudio(this.#time);
    this.#syncVideos(this.#time, true);
    this.dispatchEvent(new CustomEvent("state", { detail: true }));
    cancelAnimationFrame(this.#raf);
    this.#tick();
  }

  pause() {
    if (!this.#playing) return;
    this.#playing = false;
    this.#rate = 1;
    cancelAnimationFrame(this.#raf);
    this.#stopAudio();
    this.#pauseAllVideos();
    this.render();
    this.dispatchEvent(new CustomEvent("state", { detail: false }));
  }

  scheduleRender() {
    if (this.#renderRaf) return;
    this.#renderRaf = requestAnimationFrame(() => {
      this.#renderRaf = 0;
      this.render();
    });
  }

  #previewScale() {
    const { width, height } = this.#model.settings;
    const wrap = this.#canvas.parentElement;
    if (!wrap || !width || !height) return 1;
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const maxW = Math.max(320, wrap.clientWidth * dpr);
    const maxH = Math.max(180, wrap.clientHeight * dpr);
    return Math.min(1, maxW / width, maxH / height);
  }

  render() {
    renderFrame(
      this.#ctx,
      this.#model.state,
      this.#time,
      (clip, localT) => {
        if (clip.kind === "video") {
          const srcT = Math.max(0, clip.offset + localT * (clip.speed || 1));
          // While paused/scrubbing, prefer WebCodecs LRU frame cache (10–30× faster than <video>.currentTime!)
          if (!this.#playing) {
            const fps = this.#model.settings.fps || 30;
            const cached = this.#pool.getScrubFrame(clip.mediaId, srcT, fps, () => { if (!this.#playing) this.scheduleRender(); });
            if (cached?.exact) return cached.source;
            const src = this.#pool.getPreviewSource(clip);
            // If <video> is closer to srcT than the cached fallback (e.g. Firefox without WebCodecs H.264), prefer <video>!
            if (src?.tagName === "VIDEO" && src.readyState >= 2) {
              const vidDist = Math.abs(src.currentTime - srcT);
              if (!cached || vidDist <= cached.distSec) return src;
            }
            if (cached) return cached.source;
            return src?.readyState >= 2 ? src : null;
          }
          const src = this.#pool.getPreviewSource(clip);
          if (src?.tagName === "VIDEO" && (src.seeking || src.readyState < 2)) {
            return this.#pool.getNearestThumb(clip.mediaId, srcT) || (src.readyState >= 2 ? src : null);
          }
          return src;
        }
        return this.#pool.getPreviewSource(clip);
      },
      {
        guides: this.#guides,
        selectedClip: !this.#playing ? this.#model.selected?.clip : null,
        renderScale: this.#previewScale(),
      },
    );
  }

  #tick = () => {
    if (!this.#playing) return;
    const elapsed = (performance.now() - this.#anchorPerf) / 1000;
    const next = this.#anchorTime + elapsed * this.#rate;
    const dur = this.#model.duration;
    const startBound = this.#model.settings.inPoint ?? 0;
    const endBound = this.#model.settings.outPoint ?? dur;

    if (this.#rate > 0 && next >= endBound) {
      if (this.#loop && endBound > startBound) {
        this.seek(startBound);
        this.#raf = requestAnimationFrame(this.#tick);
        return;
      }
      this.#time = endBound;
      this.pause();
      this.dispatchEvent(new CustomEvent("time", { detail: this.#time }));
      return;
    }
    if (this.#rate < 0 && next <= startBound) {
      this.#time = startBound;
      this.pause();
      this.dispatchEvent(new CustomEvent("time", { detail: this.#time }));
      return;
    }

    this.#time = next;
    this.#syncVideos(next, true);
    this.render();
    this.dispatchEvent(new CustomEvent("time", { detail: next }));
    this.#raf = requestAnimationFrame(this.#tick);
  };

  #syncVideos(t, playing) {
    const active = new Map(); // clipId -> { mediaId, srcTime, speed }
    for (const tr of this.#model.tracks) {
      if (tr.hidden || tr.kind !== "video") continue;
      for (let j = 0; j < tr.clips.length; j++) {
        const c = tr.clips[j];
        if (c.kind !== "video" || !c.mediaId) continue;
        if (t >= c.start && t <= c.start + c.duration) {
          const srcTime = c.offset + (t - c.start) * (c.speed || 1);
          active.set(c.id, { mediaId: c.mediaId, srcTime, speed: (c.speed || 1) * Math.abs(this.#rate) });
          // Also keep outgoing clip synced during a cross-transition
          const out = crossOutgoing(tr, c, t, j);
          if (out?.kind === "video" && out.mediaId) {
            const outSrcT = Math.min(out.sourceDuration - 0.04, out.offset + (t - out.start) * (out.speed || 1));
            active.set(out.id, { mediaId: out.mediaId, srcTime: Math.max(0, outSrcT), speed: (out.speed || 1) * Math.abs(this.#rate) });
          }
        }
      }
    }

    // Pause inactive clip videos
    for (const [clipId, vid] of this.#pool.allClipVideos()) {
      if (!active.has(clipId) && !vid.paused) vid.pause();
    }

    // Sync active clip videos (coalesced seeking prevents decoder thrashing during rapid scrubbing)
    for (const [clipId, info] of active) {
      const vid = this.#pool.getClipVideo(clipId, info.mediaId);
      if (!vid) continue;
      const forward = playing && this.#rate > 0;
      vid.playbackRate = Math.max(0.25, Math.min(4, info.speed));
      const drift = Math.abs(vid.currentTime - info.srcTime);
      if (!forward) {
        if (!vid.paused) vid.pause();
        // Skip slow HTML5 <video> seeking while scrubbing when WebCodecs scrubSink handles it
        if (!this.#pool.hasScrubSink(info.mediaId) && drift > 0.025) this.#coalescedSeek(vid, info.mediaId, info.srcTime);
      } else {
        if (drift > 0.18) vid.currentTime = info.srcTime;
        if (vid.paused) vid.play().catch(() => {});
        // Use requestVideoFrameCallback when available so the compositor renders cleanly on each native decoded frame
        if (typeof vid.requestVideoFrameCallback === "function" && !vid._veRvfc) {
          vid._veRvfc = true;
          vid.requestVideoFrameCallback(() => {
            vid._veRvfc = false;
            if (this.#playing) this.scheduleRender();
          });
        }
      }
    }
  }

  #coalescedSeek(vid, mediaId, targetTime) {
    vid._veTarget = targetTime;
    if (vid.seeking) return;
    vid.onseeked = () => {
      // Cache each seeked <video> frame so subsequent scrubbing in Firefox is instant from LRU cache
      this.#pool.cacheVideoFrame(mediaId, vid.currentTime, this.#model.settings.fps || 30, vid);
      if (!this.#playing) this.scheduleRender();
      const next = vid._veTarget;
      if (next !== undefined && Math.abs(vid.currentTime - next) > 0.03) {
        vid.currentTime = next;
      }
    };
    vid.currentTime = targetTime;
  }

  #pauseAllVideos() {
    for (const [, vid] of this.#pool.allClipVideos()) {
      if (!vid.paused) vid.pause();
    }
  }

  #ensureAnalyser(ac) {
    if (!this.#analyser) {
      this.#analyser = ac.createAnalyser();
      this.#analyser.fftSize = 256;
      this.#analyser.connect(ac.destination);
      this.#meterBuf = new Float32Array(this.#analyser.fftSize);
    }
    return this.#analyser;
  }

  #startAudio(fromTime) {
    this.#stopAudio();
    const ac = this.#pool.audioCtx;
    const master = this.#ensureAnalyser(ac);
    const now = ac.currentTime;
    const rate = Math.max(0.25, this.#rate);

    for (const tr of this.#model.tracks) {
      if (tr.muted) continue;
      const trVol = tr.volume ?? 1;
      for (const c of tr.clips) {
        if (!c.mediaId || c.kind === "text" || c.kind === "image") continue;
        const buf = this.#pool.get(c.mediaId)?.audioBuffer;
        if (!buf) continue;
        const clipEnd = c.start + c.duration;
        if (clipEnd <= fromTime) continue;

        const speed = (c.speed || 1) * rate;
        const delay = Math.max(0, (c.start - fromTime) / rate);
        const playFrom = Math.max(0, fromTime - c.start);
        const srcOffset = c.offset + playFrom * (c.speed || 1);
        const playDur = (clipEnd - Math.max(fromTime, c.start)) / rate;
        if (srcOffset >= buf.duration || playDur <= 0.01) continue;

        const src = ac.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = speed;

        const gain = ac.createGain();
        const targetGain = Math.max(0, (c.volume ?? 1) * trVol);
        const startAt = now + delay;
        const endAt = startAt + playDur;

        const fadeIn = Math.max(c.fadeIn || 0, c.transitionIn?.cross ? (c.transitionIn.duration || 0) * 0.5 : 0);
        gain.gain.setValueAtTime(targetGain, startAt);
        if (fadeIn > 0 && playFrom < fadeIn) {
          const remFade = (fadeIn - playFrom) / rate;
          gain.gain.setValueAtTime(targetGain * (playFrom / fadeIn), startAt);
          gain.gain.linearRampToValueAtTime(targetGain, startAt + remFade);
        }
        if (c.fadeOut > 0) {
          const fadeStart = Math.max(startAt, endAt - c.fadeOut / rate);
          gain.gain.setValueAtTime(targetGain, fadeStart);
          gain.gain.linearRampToValueAtTime(0, endAt);
        }

        src.connect(gain).connect(master);
        // AudioBufferSourceNode.start duration is in real-time output seconds (not multiplied by playbackRate)
        src.start(startAt, srcOffset, playDur);
        this.#audioNodes.push(src);
      }
    }
  }

  #stopAudio() {
    for (const n of this.#audioNodes) {
      try { n.stop(); n.disconnect(); } catch { /* already stopped */ }
    }
    this.#audioNodes.length = 0;
  }

  dispose() {
    this.pause();
  }
}

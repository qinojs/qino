# Quirks

Known browser, WebGL2, WebCodecs, Web Audio, and MediaBunny quirks encountered in `cms.video_editor`.

**Rule:** Whenever a non-obvious browser or library quirk surfaces here, document it briefly (symptom, cause, workaround) — and check this file before changing media, playback, WebGL2, or export code.

---

## Browser Media & WebGL2

### Firefox: MP4 rotation metadata on `HTMLVideoElement` (portrait / phone videos)
- **Symptom:** Video renders rotated 90°/270° or stretched when passed directly to `createImageBitmap(videoEl)` or WebGL2 `gl.texImage2D(..., videoEl)`.
- **Cause:** Firefox ignores the MP4 display-matrix rotation in both APIs and exposes raw unrotated pixels, while `videoWidth`/`videoHeight` already report the rotated dimensions.
- **Workaround:** Stage `HTMLVideoElement` through a reused 2D canvas (`ctx.drawImage(videoEl, 0, 0, w, h)`) before caching or uploading to WebGL2 — 2D `drawImage` applies MP4 rotation consistently across Firefox, Chrome, and Safari.

### WebGL2: `texStorage2D` + `texSubImage2D` with `HTMLVideoElement`
- **Symptom:** Black frame during playback with no JS exception.
- **Cause:** When `readyState < 2` or native video surface dimensions differ from `videoWidth × videoHeight` (e.g. rotated videos), `texSubImage2D` on immutable `texStorage2D` storage silently fails with `GL_INVALID_VALUE`.
- **Workaround:** Guard `readyState >= 2` and upload via `gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)` (after 2D staging for `<video>`).

### Firefox: `OffscreenCanvas` (WebGL2) → 2D `ctx.drawImage()`
- **Symptom:** Black or transparent frames when blitting a WebGL2 `OffscreenCanvas` onto a 2D `<canvas>`.
- **Workaround:** On the main thread, use a regular `document.createElement("canvas")` with `{ preserveDrawingBuffer: true }` (in workers, use `transferToImageBitmap()`).

### Firefox (Linux): WebCodecs H.264 / MP4
- **Symptom:** `VideoDecoder.isConfigSupported()` / `vTrack.canDecode()` often return `false` for H.264; `VideoEncoder` likewise.
- **Workaround:** Fall back to `<video>` + 2D-canvas LRU cache for scrubbing; offer WebM (VP9 + Opus) for export.

---

## WebCodecs & Web Audio

### WebCodecs: `hardwareAcceleration: "prefer-hardware"` on export
- **Symptom:** `getFirstEncodableVideoCodec()` succeeds, yet encoding throws *"encoder configuration ... prefer-hardware is not supported"*.
- **Cause:** `getFirstEncodableVideoCodec()` probes with `"no-preference"` by default.
- **Workaround:** Pass `"no-preference"` to the encoder and cap bitrate proportionally to `width * height * fps`.

### WebCodecs: Missing native AAC encoder (Linux / Firefox)
- **Symptom:** MP4 export fails on the audio track because the browser lacks native `mp4a.40.2` (AAC) encoding.
- **Workaround:** Lazily import `@mediabunny/aac-encoder` (via `uncdn`) and call `registerAacEncoder()` as a software fallback.

### Web Audio: `AudioBufferSourceNode.start(when, offset, duration)` with `playbackRate !== 1`
- **Symptom:** Audio runs too long in slow motion (`0.5×`) or cuts off early in fast motion (`2×`).
- **Cause:** Per W3C Web Audio spec, `duration` counts seconds of the buffer's content, independent of `playbackRate`, not output seconds.
- **Workaround:** Pass `src.start(startAt, srcOffset, playDur * playbackRate)` for `playDur` seconds of output.

---

## MediaBunny

### `CanvasSink.getCanvas()` pooled canvas reuse
- **Symptom:** Cached scrub frames or filmstrip thumbnails all show the most recently decoded frame.
- **Cause:** With a `poolSize`, `CanvasSink` reuses its canvases (`wrapped.canvas`) and overwrites them on later decodes; without one each decode gets its own.
- **Workaround:** Snapshot before caching (`createImageBitmap(wrapped.canvas)` or `ctx.drawImage` onto an owned canvas).

### `CanvasSink.getCanvas(t)` vs. `CanvasSink.canvases(start, end)`
- **Symptom:** Sluggish scrubbing (~3–5 fps).
- **Cause:** Each `getCanvas(t)` call performs a fresh keyframe seek and decodes the full GOP up to `t`.
- **Workaround:** Iterate `sink.canvases(winStart, winEnd)` over a lookahead window to populate the LRU cache in a single sequential pass.

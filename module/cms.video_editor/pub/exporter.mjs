// Client-side hardware-accelerated video exporter using MediaBunny + WebCodecs + OfflineAudioContext.
import { renderFrame } from "./compositor.mjs";
import { loadMediaBunny } from "./media.mjs";

let aacRegistered = false;

async function pickAudioCodec(mb, format, supported, bitrate) {
  const wantsAac = format === "mp4";
  const candidates = wantsAac ? ["aac"] : supported;
  const probe = () => mb.getFirstEncodableAudioCodec(candidates, { numberOfChannels: 2, sampleRate: 48000, bitrate });
  let codec = await probe();
  if (!codec && wantsAac && !aacRegistered) {
    try {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
      registerAacEncoder();
      aacRegistered = true;
      codec = await probe();
    } catch { /* fall back below */ }
  }
  if (!codec) codec = await mb.getFirstEncodableAudioCodec(supported, { numberOfChannels: 2, sampleRate: 48000, bitrate });
  return codec;
}

/**
 * Render the timeline (or In/Out range) to an MP4 or WebM Blob.
 * @param {object} project - ProjectModel.state
 * @param {import("./media.mjs").MediaPool} pool
 * @param {object} opts - { format, width, height, fps, bitrate, startTime, endTime, onProgress, signal }
 */
export async function exportProject(project, pool, opts = {}) {
  const mb = await loadMediaBunny();
  const format = opts.format || "mp4";
  const fps = opts.fps || project.settings.fps || 30;
  const width = (opts.width || project.settings.width || 1920) & ~1;
  const height = (opts.height || project.settings.height || 1080) & ~1;
  const bitrate = opts.bitrate || 6_000_000;
  const onProgress = opts.onProgress || (() => {});
  const signal = opts.signal;

  const fullDur = computeDuration(project);
  const startTime = Math.max(0, opts.startTime ?? 0);
  const endTime = Math.min(fullDur, opts.endTime ?? fullDur);
  const duration = endTime - startTime;
  if (duration <= 0) throw new Error("Export range is empty.");

  const scaledProject = {
    ...project,
    settings: { ...project.settings, width, height, fps },
  };

  onProgress({ phase: "Preparing sources…", progress: 0.02 });

  const sinks = new Map();
  for (const m of project.media) {
    if (m.kind !== "video") continue;
    const sink = await pool.createExportSink(m.id, Math.max(width, height));
    if (sink) sinks.set(m.id, sink);
  }

  onProgress({ phase: "Mixing audio…", progress: 0.06 });
  const mixedAudio = await mixAudioOffline(project, pool, startTime, endTime);

  const outputFormat = format === "webm"
    ? new mb.WebMOutputFormat()
    : new mb.Mp4OutputFormat({ fastStart: "in-memory" });
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: outputFormat, target });

  const videoCodec = await mb.getFirstEncodableVideoCodec(outputFormat.getSupportedVideoCodecs(), { width, height });
  if (!videoCodec) throw new Error(`Browser WebCodecs cannot encode ${format.toUpperCase()} video.`);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });

  const safeBitrate = Math.min(bitrate, Math.max(1_000_000, Math.round(width * height * fps * 0.25)));
  const videoSource = new mb.CanvasSource(canvas, {
    codec: videoCodec,
    bitrate: safeBitrate,
    keyFrameInterval: 2,
    hardwareAcceleration: "no-preference",
  });
  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource = null;
  if (mixedAudio) {
    const audioCodec = await pickAudioCodec(mb, format, outputFormat.getSupportedAudioCodecs(), 128_000);
    if (audioCodec) {
      audioSource = new mb.AudioBufferSource({ codec: audioCodec, bitrate: 128_000 });
      output.addAudioTrack(audioSource);
    }
  }

  await output.start();

  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const frameDur = 1 / fps;
  let lastProgressAt = 0;

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) {
        await output.cancel?.().catch(() => {});
        throw new DOMException("Export cancelled", "AbortError");
      }
      const outT = i * frameDur;
      const t = startTime + outT;
      const resolved = new Map();

      const decodeClip = async (c, atTime) => {
        if (resolved.has(c.id)) return;
        if (c.kind === "image") {
          resolved.set(c.id, pool.getPreviewSource(c));
        } else if (c.kind === "video") {
          const srcT = Math.max(0, Math.min(c.sourceDuration - 0.03, c.offset + (atTime - c.start) * (c.speed || 1)));
          const sink = sinks.get(c.mediaId);
          if (sink) {
            const wrapped = await sink.getCanvas(srcT).catch(() => null);
            if (wrapped?.canvas) resolved.set(c.id, wrapped.canvas);
          } else {
            resolved.set(c.id, pool.getPreviewSource(c));
          }
        }
      };

      for (const tr of scaledProject.tracks) {
        if (tr.hidden || tr.kind !== "video") continue;
        for (let j = 0; j < tr.clips.length; j++) {
          const c = tr.clips[j];
          if (t < c.start || t > c.start + c.duration) continue;
          await decodeClip(c, t);
          const trIn = c.transitionIn;
          const prev = j > 0 ? tr.clips[j - 1] : null;
          if (trIn?.cross && trIn.type !== "none" && prev && t - c.start < trIn.duration && Math.abs((prev.start + prev.duration) - c.start) < 0.08) {
            await decodeClip(prev, t);
          }
        }
      }

      renderFrame(ctx, scaledProject, t, (clip) => resolved.get(clip.id) ?? null);
      await videoSource.add(outT, frameDur);

      const now = performance.now();
      if (now - lastProgressAt >= 80 || i === totalFrames - 1) {
        lastProgressAt = now;
        onProgress({
          phase: `Encoding frame ${i + 1} / ${totalFrames}`,
          progress: 0.1 + 0.82 * ((i + 1) / totalFrames),
        });
      }
    }

    videoSource.close();

    if (audioSource && mixedAudio) {
      onProgress({ phase: "Encoding audio…", progress: 0.94 });
      await audioSource.add(mixedAudio);
      audioSource.close();
    }

    onProgress({ phase: "Finalizing file…", progress: 0.98 });
    await output.finalize();
  } catch (err) {
    try { videoSource.close(); } catch { /* ignore */ }
    try { audioSource?.close(); } catch { /* ignore */ }
    throw err;
  }

  const mime = format === "webm" ? "video/webm" : "video/mp4";
  onProgress({ phase: "Done", progress: 1 });
  return new Blob([target.buffer], { type: mime });
}

function computeDuration(project) {
  let max = 0;
  for (const tr of project.tracks) {
    for (const c of tr.clips) max = Math.max(max, c.start + c.duration);
  }
  return max;
}

async function mixAudioOffline(project, pool, startTime, endTime) {
  const sampleRate = 48000;
  const duration = endTime - startTime;
  const items = [];
  for (const tr of project.tracks) {
    if (tr.muted) continue;
    const trVol = tr.volume ?? 1;
    for (const c of tr.clips) {
      if (!c.mediaId || c.kind === "text" || c.kind === "image") continue;
      if (c.start + c.duration <= startTime || c.start >= endTime) continue;
      const buf = pool.get(c.mediaId)?.audioBuffer;
      if (buf && (c.volume ?? 1) * trVol > 0) items.push({ clip: c, buf, trVol });
    }
  }
  if (!items.length) return null;

  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  for (const { clip: c, buf, trVol } of items) {
    const clipStart = Math.max(startTime, c.start);
    const clipEnd = Math.min(endTime, c.start + c.duration);
    const playDur = clipEnd - clipStart;
    if (playDur <= 0.005) continue;

    const speed = c.speed || 1;
    const srcOffset = c.offset + (clipStart - c.start) * speed;
    const outStart = clipStart - startTime;
    const outEnd = outStart + playDur;

    const src = offline.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = speed;

    const gain = offline.createGain();
    const vol = (c.volume ?? 1) * trVol;
    gain.gain.setValueAtTime(vol, outStart);

    const fadeIn = Math.max(c.fadeIn || 0, c.transitionIn?.cross ? (c.transitionIn.duration || 0) * 0.5 : 0);
    const fadeInEnd = c.start + fadeIn;
    if (fadeIn > 0 && clipStart < fadeInEnd) {
      const startFrac = (clipStart - c.start) / fadeIn;
      gain.gain.setValueAtTime(vol * startFrac, outStart);
      gain.gain.linearRampToValueAtTime(vol, Math.min(outEnd, fadeInEnd - startTime));
    }
    const fadeOutStart = c.start + c.duration - c.fadeOut;
    if (c.fadeOut > 0 && clipEnd > fadeOutStart) {
      gain.gain.setValueAtTime(vol, Math.max(outStart, fadeOutStart - startTime));
      gain.gain.linearRampToValueAtTime(0, outEnd);
    }

    src.connect(gain).connect(offline.destination);
    // AudioBufferSourceNode.start duration is in real-time output seconds (not multiplied by playbackRate)
    src.start(outStart, srcOffset, playDur);
  }
  return offline.startRendering();
}

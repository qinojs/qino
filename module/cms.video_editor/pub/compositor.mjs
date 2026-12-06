// Shared multi-track compositor (Preview + Export) with WebGL2 GPU filters, chroma-key & dual-texture GPU transitions.
import { GlProcessor, isGpuTransition, needsGpuPass } from "./gl-filter.mjs";
import { EASINGS, evaluateTransform, visibleClips } from "./model.mjs";

const ease = EASINGS["ease-in-out"];

// [outgoing, incoming] clip overrides at eased progress `p`; solo In/Out transitions use the incoming part.
const TRANSITION_FX = {
  fade: (p) => [{ alpha: 1 - p }, { alpha: p }],
  "dip-black": (p) => [{ alpha: Math.max(0, 1 - p * 2) }, { alpha: Math.max(0, p * 2 - 1) }],
  "push-left": (p, w) => [{ dx: -p * w }, { dx: (1 - p) * w }],
  "push-right": (p, w) => [{ dx: p * w }, { dx: -(1 - p) * w }],
  "slide-up": (p, _, h) => [{}, { dy: (1 - p) * h }],
  "wipe-left": (p, w, h) => [{}, { wipe: [0, 0, w * p, h] }],
  "wipe-right": (p, w, h) => [{}, { wipe: [w * (1 - p), 0, w * p, h] }],
  "zoom-in": (p) => [{ scale: 1 + p * 0.25, alpha: 1 - p }, { scale: 0.75 + p * 0.25, alpha: p }],
};
const transitionFx = (type, p, w, h) => (TRANSITION_FX[type] || TRANSITION_FX.fade)(ease(p), w, h);

let gl = null;
const getGl = () => ((gl ??= new GlProcessor()).available ? gl : null);

/** Render a single composed frame at timeline time `t` (seconds). */
export function renderFrame(ctx, project, t, resolveSource, opts = {}) {
  const { width, height, background } = project.settings;
  const scale = opts.renderScale > 0 && opts.renderScale < 1 ? opts.renderScale : 1;
  const cw = Math.max(2, Math.round(width * scale));
  const ch = Math.max(2, Math.round(height * scale));
  if (ctx.canvas.width !== cw || ctx.canvas.height !== ch) {
    ctx.canvas.width = cw;
    ctx.canvas.height = ch;
  }

  ctx.save();
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.fillStyle = background || "#000000";
  ctx.fillRect(0, 0, width, height);

  for (const { clip, prev } of visibleClips(project, t)) {
    if (!prev) { drawClip(ctx, clip, t, width, height, resolveSource); continue; }
    const tr = clip.transitionIn;
    const rawP = Math.max(0, Math.min(1, (t - clip.start) / tr.duration));
    if (isGpuTransition(tr.type) && drawGpuTransition(ctx, prev, clip, tr.type, rawP, t, width, height, cw, ch, resolveSource)) {
      continue;
    }
    const [fxOut, fxIn] = transitionFx(tr.type, rawP, width, height);
    drawClip(ctx, prev, t, width, height, resolveSource, fxOut);
    drawClip(ctx, clip, t, width, height, resolveSource, fxIn);
  }

  // Preview-only overlays (never drawn during export)
  if (opts.guides) drawGuides(ctx, width, height);
  const sel = opts.selectedClip;
  if (sel && t >= sel.start && t <= sel.start + sel.duration) drawSelectionOverlay(ctx, sel, t - sel.start, width, height);

  ctx.restore();
}

let scratchA = null;
let scratchB = null;
function renderClipToScratch(slot, clip, t, stageW, stageH, outW, outH, resolveSource) {
  let c = slot === 0 ? scratchA : scratchB;
  if (!c) {
    c = typeof document !== "undefined" ? document.createElement("canvas") : new OffscreenCanvas(outW, outH);
    if (slot === 0) scratchA = c; else scratchB = c;
  }
  if (c.width !== outW || c.height !== outH) { c.width = outW; c.height = outH; }
  const sctx = c.getContext("2d");
  sctx.save();
  sctx.clearRect(0, 0, outW, outH);
  if (outW !== stageW || outH !== stageH) sctx.scale(outW / stageW, outH / stageH);
  drawClip(sctx, clip, t, stageW, stageH, resolveSource, {});
  sctx.restore();
  return c;
}

function drawGpuTransition(ctx, prev, clip, type, progress, t, stageW, stageH, outW, outH, resolveSource) {
  const gpu = getGl();
  if (!gpu) return false;
  const from = renderClipToScratch(0, prev, t, stageW, stageH, outW, outH, resolveSource);
  const to = renderClipToScratch(1, clip, t, stageW, stageH, outW, outH, resolveSource);
  const out = gpu.transition(from, to, type, progress, outW, outH);
  if (!out) return false;
  ctx.drawImage(out, 0, 0, stageW, stageH);
  return true;
}

/** Draw one clip; `fx` (cross transition part) replaces the clip's own In/Out transitions. */
function drawClip(ctx, clip, t, stageW, stageH, resolveSource, fx) {
  const localT = Math.max(0, Math.min(clip.duration, t - clip.start));
  const tr = evaluateTransform(clip, localT);
  const s = { alpha: tr.opacity ?? 1, dx: tr.x ?? 0, dy: tr.y ?? 0, scale: tr.scale ?? 1, wipe: null };
  if (fx) applyFx(s, fx);
  else {
    soloFx(s, clip.transitionIn, localT, stageW, stageH);
    soloFx(s, clip.transitionOut, clip.duration - localT, stageW, stageH);
  }
  if (s.alpha <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = Math.min(1, s.alpha);
  ctx.globalCompositeOperation = clip.blendMode || "source-over";
  if (s.wipe) {
    ctx.beginPath();
    ctx.rect(...s.wipe);
    ctx.clip();
  }
  ctx.translate(stageW / 2 + s.dx, stageH / 2 + s.dy);
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  if (s.scale !== 1) ctx.scale(s.scale, s.scale);

  let usedGpu = false;
  if (clip.kind === "text" && clip.text) {
    drawText(ctx, clip.text, stageW);
  } else {
    let src = resolveSource(clip, localT);
    if (src) {
      if (needsGpuPass(clip.color, clip.chroma)) {
        const gpuOut = getGl()?.process(src, clip.color, clip.chroma);
        if (gpuOut) { src = gpuOut; usedGpu = true; }
        else ctx.filter = buildFilter(clip.color) || "none";
      }
      drawMedia(ctx, src, clip.crop, stageW, stageH);
    }
  }
  ctx.restore();

  // 2D vignette fallback when WebGL2 didn't already render it on the GPU
  if (!usedGpu && clip.color?.vignette > 0) drawVignette(ctx, stageW, stageH, clip.color.vignette / 100);
}

function soloFx(s, trans, elapsed, stageW, stageH) {
  if (!trans || trans.type === "none" || !(trans.duration > 0) || elapsed >= trans.duration) return;
  applyFx(s, transitionFx(trans.type, elapsed / trans.duration, stageW, stageH)[1]);
}

function applyFx(s, fx) {
  if (fx.alpha !== undefined) s.alpha *= fx.alpha;
  if (fx.scale !== undefined) s.scale *= fx.scale;
  s.dx += fx.dx || 0;
  s.dy += fx.dy || 0;
  if (fx.wipe) s.wipe = fx.wipe;
}

export function buildFilter(c) {
  if (!c) return "";
  const parts = [];
  if (c.brightness !== 100) parts.push(`brightness(${c.brightness}%)`);
  if (c.contrast !== 100) parts.push(`contrast(${c.contrast}%)`);
  if (c.saturation !== 100) parts.push(`saturate(${c.saturation}%)`);
  if (c.hue) parts.push(`hue-rotate(${c.hue}deg)`);
  if (c.blur) parts.push(`blur(${c.blur}px)`);
  return parts.join(" ");
}

function drawMedia(ctx, src, crop, stageW, stageH) {
  const sw = src.videoWidth || src.naturalWidth || src.width || 0;
  const sh = src.videoHeight || src.naturalHeight || src.height || 0;
  if (!sw || !sh) return;

  const top = ((crop?.top ?? 0) / 100) * sh;
  const left = ((crop?.left ?? 0) / 100) * sw;
  const cw = Math.max(1, sw - left - ((crop?.right ?? 0) / 100) * sw);
  const ch = Math.max(1, sh - top - ((crop?.bottom ?? 0) / 100) * sh);
  const fit = Math.min(stageW / cw, stageH / ch);
  const dw = cw * fit;
  const dh = ch * fit;
  ctx.drawImage(src, left, top, cw, ch, -dw / 2, -dh / 2, dw, dh);
}

function drawText(ctx, text, stageW) {
  const size = text.size || 64;
  ctx.font = `${text.weight || 700} ${size}px ${text.font || "system-ui, sans-serif"}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = text.align || "center";

  const lines = String(text.content || "").split("\n");
  const lineH = size * 1.25;
  const totalH = lines.length * lineH;
  const maxW = Math.min(stageW * 0.9, Math.max(...lines.map((l) => ctx.measureText(l).width), 20));
  const padX = size * 0.45;
  const padY = size * 0.25;

  if (text.bg && text.bg !== "transparent") {
    ctx.fillStyle = text.bg;
    const rx = text.align === "left" ? -padX : text.align === "right" ? -maxW - padX : -maxW / 2 - padX;
    ctx.beginPath();
    ctx.roundRect(rx, -totalH / 2 - padY, maxW + padX * 2, totalH + padY * 2, size * 0.18);
    ctx.fill();
  }

  if (text.outlineWidth > 0) {
    ctx.lineWidth = text.outlineWidth;
    ctx.strokeStyle = text.outline || "#000000";
    ctx.lineJoin = "round";
  }
  ctx.fillStyle = text.color || "#ffffff";
  lines.forEach((line, i) => {
    const y = -totalH / 2 + lineH * (i + 0.5);
    if (text.outlineWidth > 0) ctx.strokeText(line, 0, y);
    ctx.fillText(line, 0, y);
  });
}

/** Logical stage bounding box (unscaled) for a visual clip — shared by selection overlay & canvas hit-testing. */
export function getClipBounds(clip, stageW, stageH) {
  return {
    w: clip.kind === "text" ? Math.min(stageW * 0.65, 560) : stageW * 0.96,
    h: clip.kind === "text" ? Math.max(90, (clip.text?.size || 64) * 2.2) : stageH * 0.96,
  };
}

/** Corner points of a `w`×`h` box centered on the origin. */
export const corners = (w, h) => [[-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2]];

function drawSelectionOverlay(ctx, clip, localT, stageW, stageH) {
  if (clip.kind === "audio") return;
  const tr = evaluateTransform(clip, localT);
  const { w: bw, h: bh } = getClipBounds(clip, stageW, stageH);
  const scale = tr.scale || 1;
  const lw = Math.max(2, stageW / 500) / scale;

  ctx.save();
  ctx.translate(stageW / 2 + (tr.x || 0), stageH / 2 + (tr.y || 0));
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  if (scale !== 1) ctx.scale(scale, scale);

  ctx.strokeStyle = "#3b82f6";
  ctx.lineWidth = lw;
  ctx.setLineDash([lw * 3, lw * 2]);
  ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);

  // Corner handles
  ctx.setLineDash([]);
  const hs = lw * 4.5;
  ctx.fillStyle = "#ffffff";
  for (const [cx, cy] of corners(bw, bh)) {
    ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
    ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
  }
  ctx.restore();
}

function drawVignette(ctx, w, h, strength) {
  const cx = w / 2, cy = h / 2;
  const r = Math.hypot(cx, cy);
  const grad = ctx.createRadialGradient(cx, cy, r * 0.35, cx, cy, r);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, strength * 0.85)})`);
  ctx.save();
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawGuides(ctx, w, h) {
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, w / 900);
  ctx.beginPath();
  for (const f of [1 / 3, 2 / 3]) {
    ctx.moveTo(w * f, 0); ctx.lineTo(w * f, h);
    ctx.moveTo(0, h * f); ctx.lineTo(w, h * f);
  }
  ctx.stroke();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = "rgba(59,130,246,0.45)";
  ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
  ctx.restore();
}

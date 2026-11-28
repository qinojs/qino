// Shared multi-track compositor (Preview + Export) with WebGL2 GPU filter/chroma-key pass and true cross transitions.
import { GlProcessor, needsGpuPass } from "./gl-filter.mjs";
import { evaluateTransform } from "./model.mjs";

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

let sharedGl = null;
function getGl() {
  if (sharedGl === null) sharedGl = new GlProcessor();
  return sharedGl.available ? sharedGl : null;
}

/** Render a single composed frame at timeline time `t` (seconds). */
export function renderFrame(ctx, project, t, resolveSource, opts = {}) {
  const { width, height, background } = project.settings;
  const scale = opts.renderScale && opts.renderScale > 0 && opts.renderScale < 1 ? opts.renderScale : 1;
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

  // Tracks are stored top-to-bottom in UI order; draw bottom-to-top so upper tracks overlay lower ones.
  for (let i = project.tracks.length - 1; i >= 0; i--) {
    const track = project.tracks[i];
    if (track.hidden || track.kind === "audio") continue;

    for (let j = 0; j < track.clips.length; j++) {
      const clip = track.clips[j];
      if (t < clip.start || t > clip.start + clip.duration) continue;

      // True clip-to-clip cross transition with the preceding adjacent clip
      const trIn = clip.transitionIn;
      const prev = j > 0 ? track.clips[j - 1] : null;
      const isCross = trIn?.cross && trIn.type && trIn.type !== "none" && trIn.duration > 0 &&
        prev && Math.abs((prev.start + prev.duration) - clip.start) < 0.08 &&
        t - clip.start < trIn.duration;

      if (isCross) {
        const p = easeInOut(Math.max(0, Math.min(1, (t - clip.start) / trIn.duration)));
        drawCrossTransition(ctx, prev, clip, trIn.type, p, t, width, height, resolveSource);
      } else {
        drawClip(ctx, clip, t, width, height, resolveSource);
      }
    }
  }

  // Preview-only overlays (never drawn during export)
  if (opts.guides) drawGuides(ctx, width, height);
  if (opts.selectedClip && t >= opts.selectedClip.start && t <= opts.selectedClip.start + opts.selectedClip.duration) {
    drawSelectionOverlay(ctx, opts.selectedClip, t - opts.selectedClip.start, width, height);
  }

  ctx.restore();
}

function drawCrossTransition(ctx, outClip, inClip, type, p, t, w, h, resolveSource) {
  switch (type) {
    case "dip-black":
      if (p < 0.5) drawClip(ctx, outClip, t, w, h, resolveSource, { alphaMul: 1 - p * 2, skipIn: true });
      else drawClip(ctx, inClip, t, w, h, resolveSource, { alphaMul: (p - 0.5) * 2, skipIn: true });
      break;
    case "push-left":
      drawClip(ctx, outClip, t, w, h, resolveSource, { dx: -p * w, skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { dx: (1 - p) * w, skipIn: true });
      break;
    case "push-right":
      drawClip(ctx, outClip, t, w, h, resolveSource, { dx: p * w, skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { dx: -(1 - p) * w, skipIn: true });
      break;
    case "slide-up":
      drawClip(ctx, outClip, t, w, h, resolveSource, { skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { dy: (1 - p) * h, skipIn: true });
      break;
    case "wipe-left":
      drawClip(ctx, outClip, t, w, h, resolveSource, { skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { wipe: { x: 0, y: 0, w: w * p, h }, skipIn: true });
      break;
    case "wipe-right":
      drawClip(ctx, outClip, t, w, h, resolveSource, { skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { wipe: { x: w * (1 - p), y: 0, w: w * p, h }, skipIn: true });
      break;
    case "zoom-in":
      drawClip(ctx, outClip, t, w, h, resolveSource, { scaleMul: 1 + p * 0.25, alphaMul: 1 - p, skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { scaleMul: 0.75 + p * 0.25, alphaMul: p, skipIn: true });
      break;
    case "fade":
    default: // Cross Dissolve
      drawClip(ctx, outClip, t, w, h, resolveSource, { alphaMul: 1 - p, skipIn: true });
      drawClip(ctx, inClip, t, w, h, resolveSource, { alphaMul: p, skipIn: true });
      break;
  }
}

function drawClip(ctx, clip, t, stageW, stageH, resolveSource, override = {}) {
  const localT = Math.max(0, Math.min(clip.duration, t - clip.start));
  const remT = clip.duration - localT;
  const tr = evaluateTransform(clip, localT);

  let alpha = (tr.opacity ?? 1) * (override.alphaMul ?? 1);
  let tx = (tr.x ?? 0) + (override.dx ?? 0);
  let ty = (tr.y ?? 0) + (override.dy ?? 0);
  let scale = (tr.scale ?? 1) * (override.scaleMul ?? 1);
  const rot = ((tr.rotation ?? 0) * Math.PI) / 180;
  let wipe = override.wipe ?? null;

  if (!override.skipIn && clip.transitionIn?.type && clip.transitionIn.type !== "none" && clip.transitionIn.duration > 0) {
    const p = Math.min(1, localT / clip.transitionIn.duration);
    if (p < 1) ({ alpha, tx, ty, scale, wipe } = applySoloTransition(clip.transitionIn.type, easeInOut(p), { alpha, tx, ty, scale, wipe }, stageW, stageH));
  }
  if (!override.skipIn && clip.transitionOut?.type && clip.transitionOut.type !== "none" && clip.transitionOut.duration > 0) {
    const p = Math.min(1, remT / clip.transitionOut.duration);
    if (p < 1) ({ alpha, tx, ty, scale, wipe } = applySoloTransition(clip.transitionOut.type, easeInOut(p), { alpha, tx, ty, scale, wipe }, stageW, stageH));
  }

  if (alpha <= 0.001) return;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.globalCompositeOperation = clip.blendMode || "source-over";

  if (wipe) {
    ctx.beginPath();
    ctx.rect(wipe.x, wipe.y, wipe.w, wipe.h);
    ctx.clip();
  }

  ctx.translate(stageW / 2 + tx, stageH / 2 + ty);
  if (rot) ctx.rotate(rot);
  if (scale !== 1) ctx.scale(scale, scale);

  let usedGpu = false;
  if (clip.kind === "text" && clip.text) {
    drawText(ctx, clip.text, stageW);
  } else {
    let src = resolveSource(clip, localT);
    if (src) {
      if (needsGpuPass(clip.color, clip.chroma)) {
        const gl = getGl();
        const gpuOut = gl?.process(src, clip.color, clip.chroma);
        if (gpuOut) { src = gpuOut; usedGpu = true; }
        else {
          const filter = buildFilter(clip.color);
          if (filter) ctx.filter = filter;
        }
      }
      drawMedia(ctx, src, clip.crop, stageW, stageH);
    }
  }

  ctx.restore();

  // Only draw 2D vignette fallback if WebGL2 didn't already render it on the GPU
  if (!usedGpu && clip.color?.vignette > 0) drawVignette(ctx, stageW, stageH, clip.color.vignette / 100);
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

function applySoloTransition(type, e, state, stageW, stageH) {
  const s = { ...state };
  switch (type) {
    case "fade":
    case "dip-black": s.alpha *= e; break;
    case "push-left":
    case "slide-left": s.tx += (1 - e) * stageW; break;
    case "push-right":
    case "slide-right": s.tx -= (1 - e) * stageW; break;
    case "slide-up": s.ty += (1 - e) * stageH; break;
    case "zoom-in": s.scale *= 0.65 + 0.35 * e; s.alpha *= e; break;
    case "wipe-left": s.wipe = { x: 0, y: 0, w: stageW * e, h: stageH }; break;
    case "wipe-right": s.wipe = { x: stageW * (1 - e), y: 0, w: stageW * e, h: stageH }; break;
  }
  return s;
}

function drawMedia(ctx, src, crop, stageW, stageH) {
  const sw = src.videoWidth || src.naturalWidth || src.width || 0;
  const sh = src.videoHeight || src.naturalHeight || src.height || 0;
  if (!sw || !sh) return;

  const top = ((crop?.top ?? 0) / 100) * sh;
  const bottom = ((crop?.bottom ?? 0) / 100) * sh;
  const left = ((crop?.left ?? 0) / 100) * sw;
  const right = ((crop?.right ?? 0) / 100) * sw;
  const cw = Math.max(1, sw - left - right);
  const ch = Math.max(1, sh - top - bottom);

  const fit = Math.min(stageW / cw, stageH / ch);
  const dw = cw * fit;
  const dh = ch * fit;

  ctx.drawImage(src, left, top, cw, ch, -dw / 2, -dh / 2, dw, dh);
}

function drawText(ctx, text, stageW) {
  const size = text.size || 64;
  const weight = text.weight || 700;
  const font = text.font || "system-ui, sans-serif";
  ctx.font = `${weight} ${size}px ${font}`;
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
    roundRect(ctx, rx, -totalH / 2 - padY, maxW + padX * 2, totalH + padY * 2, size * 0.18);
    ctx.fill();
  }

  for (let i = 0; i < lines.length; i++) {
    const y = -totalH / 2 + lineH * (i + 0.5);
    if (text.outlineWidth > 0) {
      ctx.lineWidth = text.outlineWidth;
      ctx.strokeStyle = text.outline || "#000000";
      ctx.lineJoin = "round";
      ctx.strokeText(lines[i], 0, y);
    }
    ctx.fillStyle = text.color || "#ffffff";
    ctx.fillText(lines[i], 0, y);
  }
}

/** Logical stage bounding box (unscaled) for a visual clip — shared by selection overlay & canvas hit-testing. */
export function getClipBounds(clip, stageW, stageH) {
  return {
    w: clip.kind === "text" ? Math.min(stageW * 0.65, 560) : stageW * 0.96,
    h: clip.kind === "text" ? Math.max(90, (clip.text?.size || 64) * 2.2) : stageH * 0.96,
  };
}

function drawSelectionOverlay(ctx, clip, localT, stageW, stageH) {
  if (clip.kind === "audio") return;
  const tr = evaluateTransform(clip, localT);
  const { w: bw, h: bh } = getClipBounds(clip, stageW, stageH);
  const lw = Math.max(2, stageW / 500);

  ctx.save();
  ctx.translate(stageW / 2 + (tr.x || 0), stageH / 2 + (tr.y || 0));
  if (tr.rotation) ctx.rotate((tr.rotation * Math.PI) / 180);
  if (tr.scale && tr.scale !== 1) ctx.scale(tr.scale, tr.scale);

  ctx.strokeStyle = "#3b82f6";
  ctx.lineWidth = lw / (tr.scale || 1);
  ctx.setLineDash([lw * 3, lw * 2]);
  ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);

  // Corner handles
  ctx.setLineDash([]);
  const hs = (lw * 4.5) / (tr.scale || 1);
  ctx.fillStyle = "#ffffff";
  for (const [cx, cy] of [[-bw / 2, -bh / 2], [bw / 2, -bh / 2], [-bw / 2, bh / 2], [bw / 2, bh / 2]]) {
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
  for (const frac of [1 / 3, 2 / 3]) {
    ctx.beginPath(); ctx.moveTo(w * frac, 0); ctx.lineTo(w * frac, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, h * frac); ctx.lineTo(w, h * frac); ctx.stroke();
  }
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = "rgba(59,130,246,0.45)";
  ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

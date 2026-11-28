// Context-sensitive property inspector with keyframe toggles, WebGL2 color grading, chroma key, crop & audio controls.
import { COLOR_PRESETS, DEFAULT_CHROMA, DEFAULT_COLOR, DEFAULT_CROP, DEFAULT_TRANSFORM, evaluateTransform, round2, TRANSITIONS } from "./model.mjs";

const TRANSITION_OPTS = TRANSITIONS.map((t) => [t.type, t.label]);
const BLEND_MODES = ["source-over", "screen", "multiply", "overlay", "lighten", "darken"];

const PRESETS = [
  ["1920x1080", "16:9 Full HD (1920×1080)"],
  ["1280x720", "16:9 HD (1280×720)"],
  ["1080x1920", "9:16 Vertical (1080×1920)"],
  ["1080x1080", "1:1 Square (1080×1080)"],
  ["1440x1080", "4:3 Classic (1440×1080)"],
];

export class InspectorUI {
  #root;
  #model;
  #playback;
  #lastKey = "";

  constructor(container, model, playback) {
    this.#root = container;
    this.#model = model;
    this.#playback = playback;
    this.#model.addEventListener("select", () => this.render(true));
    // Skip expensive DOM rebuilds during continuous drags/sliders; refresh once the gesture ends
    this.#model.addEventListener("change", () => { if (!this.#model.inBatch) this.render(false); });
    this.#model.addEventListener("history", () => this.render(false));
    this.#playback?.addEventListener("time", () => {
      if (!this.#playback.playing && !this.#model.inBatch && this.#model.selected?.clip?.keyframes && Object.keys(this.#model.selected.clip.keyframes).length) {
        this.render(false);
      }
    });
    this.render(true);
  }

  render(force = false) {
    const sel = this.#model.selected;
    const key = sel ? `clip:${sel.clip.id}:${sel.clip.kind}` : "project";
    if (!force && key === this.#lastKey && this.#root.contains(document.activeElement)) return;
    this.#lastKey = key;
    this.#root.innerHTML = "";
    sel ? this.#renderClip(sel.clip) : this.#renderProject();
  }

  #renderProject() {
    const s = this.#model.settings;
    const sec = this.#section("Project Settings");

    const curPreset = `${s.width}x${s.height}`;
    sec.append(
      this.#select("Preset", PRESETS, PRESETS.some(([v]) => v === curPreset) ? curPreset : "", (val) => {
        if (!val) return;
        const [w, h] = val.split("x").map(Number);
        this.#model.updateSettings({ width: w, height: h });
      }, true),
      this.#num("Width", s.width, 160, 3840, 2, (v) => this.#model.updateSettings({ width: v & ~1 })),
      this.#num("Height", s.height, 160, 3840, 2, (v) => this.#model.updateSettings({ height: v & ~1 })),
      this.#select("FPS", [["24", "24 fps"], ["25", "25 fps"], ["30", "30 fps"], ["60", "60 fps"]], String(s.fps), (v) => {
        this.#model.updateSettings({ fps: Number(v) });
      }),
      this.#color("Background", s.background, (v) => this.#model.updateSettings({ background: v })),
    );
    this.#root.append(sec);
  }

  #renderClip(clip) {
    const id = clip.id;
    const up = (patch) => this.#model.updateClip(id, patch);
    const localT = Math.max(0, Math.min(clip.duration, (this.#playback?.time ?? clip.start) - clip.start));
    const evalTr = evaluateTransform(clip, localT);

    // Timing
    const timing = this.#section("Clip");
    const durRow = this.#num("Duration (s)", round2(clip.duration), 0.1, 3600, 0.05, (v) => up({ duration: Math.max(0.1, v) }));
    const durInput = durRow.querySelector("input");
    timing.append(
      this.#text("Name", clip.name, (v) => up({ name: v })),
      this.#num("Start (s)", round2(clip.start), 0, 3600, 0.05, (v) => up({ start: Math.max(0, v) })),
      durRow,
    );
    if (clip.kind === "video" || clip.kind === "audio") {
      timing.append(this.#range("Speed", clip.speed, 0.25, 4, 0.05, "×", (v) => {
        up({ speed: v });
        durInput.value = String(round2(clip.duration)); // keep Duration input in sync while dragging Speed
      }));
    }
    this.#root.append(timing);

    // Text styling
    if (clip.kind === "text" && clip.text) {
      const t = clip.text;
      const tSec = this.#section("Text");
      tSec.append(
        this.#textarea("Content", t.content, (v) => up({ text: { content: v } })),
        this.#num("Font Size", t.size, 12, 240, 2, (v) => up({ text: { size: v } })),
        this.#select("Weight", [["400", "Regular"], ["600", "SemiBold"], ["700", "Bold"], ["900", "Black"]], String(t.weight), (v) => up({ text: { weight: Number(v) } })),
        this.#select("Align", [["left", "Left"], ["center", "Center"], ["right", "Right"]], t.align, (v) => up({ text: { align: v } })),
        this.#color("Color", t.color, (v) => up({ text: { color: v } })),
        this.#text("Background", t.bg, (v) => up({ text: { bg: v } })),
        this.#num("Outline px", t.outlineWidth, 0, 20, 1, (v) => up({ text: { outlineWidth: v } })),
        this.#color("Outline", t.outline, (v) => up({ text: { outline: v } })),
      );
      this.#root.append(tSec);
    }

    // Transform & Keyframes (visual clips)
    if (clip.kind !== "audio") {
      const setProp = (prop, val) => {
        if (clip.keyframes?.[prop]?.length) this.#model.setKeyframe(id, prop, localT, val);
        else up({ transform: { [prop]: val } });
      };
      const trSec = this.#section("Transform", () => up({ transform: DEFAULT_TRANSFORM(), keyframes: {} }));
      trSec.append(
        this.#kfRow(clip, "x", localT, evalTr.x, this.#num("Pos X", Math.round(evalTr.x), -2000, 2000, 2, (v) => setProp("x", v))),
        this.#kfRow(clip, "y", localT, evalTr.y, this.#num("Pos Y", Math.round(evalTr.y), -2000, 2000, 2, (v) => setProp("y", v))),
        this.#kfRow(clip, "scale", localT, evalTr.scale, this.#range("Scale", evalTr.scale, 0.05, 4, 0.02, "×", (v) => setProp("scale", v))),
        this.#kfRow(clip, "rotation", localT, evalTr.rotation, this.#range("Rotation", evalTr.rotation, -180, 180, 1, "°", (v) => setProp("rotation", v))),
        this.#kfRow(clip, "opacity", localT, evalTr.opacity, this.#range("Opacity", evalTr.opacity, 0, 1, 0.02, "", (v) => setProp("opacity", v))),
        this.#select("Blend", BLEND_MODES.map((m) => [m, m]), clip.blendMode || "source-over", (v) => up({ blendMode: v })),
      );
      this.#root.append(trSec);

      // Transitions (In uses setCutTransition so adjacent clips automatically get a true cross-transition)
      const transSec = this.#section("Transitions");
      transSec.append(
        this.#select("In", TRANSITION_OPTS, clip.transitionIn?.type || "none", (v) => this.#model.setCutTransition(id, v, clip.transitionIn?.duration ?? 0.6)),
        this.#range("In Dur", clip.transitionIn?.duration ?? 0.5, 0.1, 3, 0.05, "s", (v) => up({ transitionIn: { duration: v } })),
        this.#select("Out", TRANSITION_OPTS, clip.transitionOut?.type || "none", (v) => up({ transitionOut: { type: v } })),
        this.#range("Out Dur", clip.transitionOut?.duration ?? 0.5, 0.1, 3, 0.05, "s", (v) => up({ transitionOut: { duration: v } })),
      );
      this.#root.append(transSec);
    }

    // Crop & Color Grading (video & image)
    if (clip.kind === "video" || clip.kind === "image") {
      const cr = clip.crop;
      const crSec = this.#section("Crop (%)", () => up({ crop: DEFAULT_CROP() }));
      crSec.append(
        this.#range("Top", cr.top, 0, 49, 1, "%", (v) => up({ crop: { top: v } })),
        this.#range("Bottom", cr.bottom, 0, 49, 1, "%", (v) => up({ crop: { bottom: v } })),
        this.#range("Left", cr.left, 0, 49, 1, "%", (v) => up({ crop: { left: v } })),
        this.#range("Right", cr.right, 0, 49, 1, "%", (v) => up({ crop: { right: v } })),
      );
      this.#root.append(crSec);

      const col = clip.color;
      const colSec = this.#section("Color", () => up({ color: DEFAULT_COLOR() }));
      const presetsRow = document.createElement("div");
      presetsRow.className = "-color-presets";
      for (const p of Object.values(COLOR_PRESETS)) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = p.label;
        b.onclick = () => { up({ color: p.color }); this.render(true); };
        presetsRow.append(b);
      }
      colSec.append(
        presetsRow,
        this.#range("Exposure", col.exposure ?? 0, -100, 100, 1, "", (v) => up({ color: { exposure: v } })),
        this.#range("Highlights", col.highlights ?? 0, -100, 100, 1, "", (v) => up({ color: { highlights: v } })),
        this.#range("Shadows", col.shadows ?? 0, -100, 100, 1, "", (v) => up({ color: { shadows: v } })),
        this.#range("Brightness", col.brightness ?? 100, 0, 200, 1, "%", (v) => up({ color: { brightness: v } })),
        this.#range("Contrast", col.contrast ?? 100, 0, 200, 1, "%", (v) => up({ color: { contrast: v } })),
        this.#range("Saturation", col.saturation ?? 100, 0, 200, 1, "%", (v) => up({ color: { saturation: v } })),
        this.#range("Temp", col.temperature ?? 0, -100, 100, 1, "", (v) => up({ color: { temperature: v } })),
        this.#range("Tint", col.tint ?? 0, -100, 100, 1, "", (v) => up({ color: { tint: v } })),
        this.#range("Hue", col.hue ?? 0, -180, 180, 1, "°", (v) => up({ color: { hue: v } })),
        this.#range("Sharpen", col.sharpen ?? 0, 0, 100, 1, "%", (v) => up({ color: { sharpen: v } })),
        this.#range("Blur", col.blur ?? 0, 0, 20, 0.5, "px", (v) => up({ color: { blur: v } })),
        this.#range("Vignette", col.vignette ?? 0, 0, 100, 1, "%", (v) => up({ color: { vignette: v } })),
      );
      this.#root.append(colSec);

      // Chroma Key (GPU Greenscreen / Bluescreen)
      const ch = clip.chroma || DEFAULT_CHROMA();
      const chSec = this.#section("Chroma Key (GPU)", () => up({ chroma: DEFAULT_CHROMA() }));
      chSec.append(
        this.#check("Enable", !!ch.enabled, (v) => { up({ chroma: { enabled: v } }); this.render(true); }),
        this.#color("Key Color", ch.color || "#00b140", (v) => up({ chroma: { color: v } })),
        this.#range("Similarity", ch.similarity ?? 0.32, 0.02, 0.7, 0.01, "", (v) => up({ chroma: { similarity: v } })),
        this.#range("Smoothness", ch.smoothness ?? 0.12, 0.01, 0.5, 0.01, "", (v) => up({ chroma: { smoothness: v } })),
      );
      this.#root.append(chSec);
    }

    // Audio
    if (clip.kind === "video" || clip.kind === "audio") {
      const audSec = this.#section("Audio");
      audSec.append(
        this.#range("Volume", clip.volume, 0, 2, 0.05, "×", (v) => up({ volume: v })),
        this.#range("Fade In", clip.fadeIn, 0, 5, 0.1, "s", (v) => up({ fadeIn: v })),
        this.#range("Fade Out", clip.fadeOut, 0, 5, 0.1, "s", (v) => up({ fadeOut: v })),
      );
      this.#root.append(audSec);
    }
  }

  #kfRow(clip, prop, localT, currentVal, rowEl) {
    const active = this.#model.hasKeyframeNear(clip, prop, localT);
    const hasAny = !!clip.keyframes?.[prop]?.length;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `-kf-btn${active ? " -active" : hasAny ? " -animated" : ""}`;
    btn.textContent = "◆";
    btn.title = active ? `Remove ${prop} keyframe` : `Add ${prop} keyframe @ ${localT.toFixed(2)}s`;
    btn.onclick = (e) => {
      e.preventDefault();
      active ? this.#model.removeKeyframe(clip.id, prop, localT) : this.#model.setKeyframe(clip.id, prop, localT, currentVal);
      this.render(true);
    };
    rowEl.classList.add("-has-kf");
    rowEl.prepend(btn);
    return rowEl;
  }

  #section(title, onReset) {
    const el = document.createElement("fieldset");
    el.className = "-insp-sec";
    const leg = document.createElement("legend");
    leg.textContent = title;
    if (onReset) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "-reset";
      btn.textContent = "Reset";
      btn.onclick = () => { onReset(); this.render(true); };
      leg.append(btn);
    }
    el.append(leg);
    return el;
  }

  #row(label, control) {
    const row = document.createElement("label");
    row.className = "-insp-row";
    const span = document.createElement("span");
    span.textContent = label;
    row.append(span, control);
    return row;
  }

  #text(label, value, onChange) {
    const inp = document.createElement("input");
    inp.type = "text";
    inp.value = value ?? "";
    inp.onchange = () => onChange(inp.value);
    return this.#row(label, inp);
  }

  #textarea(label, value, onChange) {
    const inp = document.createElement("textarea");
    inp.rows = 3;
    inp.value = value ?? "";
    inp.oninput = () => onChange(inp.value);
    return this.#row(label, inp);
  }

  #num(label, value, min, max, step, onChange) {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.min = min; inp.max = max; inp.step = step;
    inp.value = value;
    inp.onchange = () => { const n = Number(inp.value); if (Number.isFinite(n)) onChange(n); };
    return this.#row(label, inp);
  }

  #check(label, checked, onChange) {
    const inp = document.createElement("input");
    inp.type = "checkbox";
    inp.checked = !!checked;
    inp.style.width = "auto";
    inp.onchange = () => onChange(inp.checked);
    return this.#row(label, inp);
  }

  #color(label, value, onChange) {
    const inp = document.createElement("input");
    inp.type = "color";
    inp.value = /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#ffffff";
    inp.oninput = () => onChange(inp.value);
    return this.#row(label, inp);
  }

  #select(label, options, value, onChange, allowCustom = false) {
    const sel = document.createElement("select");
    if (allowCustom) {
      const opt = document.createElement("option");
      opt.value = ""; opt.textContent = "Custom";
      sel.append(opt);
    }
    for (const [v, text] of options) {
      const opt = document.createElement("option");
      opt.value = v; opt.textContent = text;
      sel.append(opt);
    }
    sel.value = value;
    sel.onchange = () => onChange(sel.value);
    return this.#row(label, sel);
  }

  #range(label, value, min, max, step, unit, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "-range-wrap";
    const inp = document.createElement("input");
    inp.type = "range";
    inp.min = min; inp.max = max; inp.step = step;
    inp.value = value;
    const val = document.createElement("output");
    val.textContent = `${round2(value)}${unit}`;
    inp.addEventListener("pointerdown", () => this.#model.beginBatch());
    inp.addEventListener("pointerup", () => this.#model.endBatch());
    inp.addEventListener("input", () => {
      const n = Number(inp.value);
      val.textContent = `${round2(n)}${unit}`;
      onChange(n);
    });
    wrap.append(inp, val);
    return this.#row(label, wrap);
  }
}

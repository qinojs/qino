// WebGL2 GPU processor (GLSL ES 3.00):
// 1) Single-pass color grading (exposure, shadows, highlights, brightness, contrast, saturation, hue, temp, tint, sharpen, blur, vignette) + chroma key.
// 2) Dual-texture GPU transitions (zoom-blur, whip-left, whip-right, blur-dissolve, glitch, radial-wipe).

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FS_FILTER = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_exposure;
uniform float u_shadows;
uniform float u_highlights;
uniform float u_brightness;
uniform float u_contrast;
uniform float u_saturation;
uniform float u_hue;
uniform float u_temp;
uniform float u_tint;
uniform float u_sharpen;
uniform float u_blur;
uniform float u_vignette;
uniform int u_chromaOn;
uniform vec3 u_chromaKey;
uniform float u_chromaSim;
uniform float u_chromaSmooth;
in vec2 v_uv;
out vec4 outColor;

vec3 rgb2ycbcr(vec3 c) {
  return vec3(
    0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b,
    0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b
  );
}

vec3 hueRotate(vec3 col, float rad) {
  const vec3 k = vec3(0.57735026919);
  float c = cos(rad);
  return col * c + cross(k, col) * sin(rad) + k * dot(k, col) * (1.0 - c);
}

vec4 sampleBlur(vec2 uv, float radius) {
  vec2 o = u_texel * radius;
  vec4 sum = texture(u_tex, uv) * 0.227027;
  sum += texture(u_tex, uv + vec2( o.x,  0.0)) * 0.121622;
  sum += texture(u_tex, uv + vec2(-o.x,  0.0)) * 0.121622;
  sum += texture(u_tex, uv + vec2( 0.0,  o.y)) * 0.121622;
  sum += texture(u_tex, uv + vec2( 0.0, -o.y)) * 0.121622;
  sum += texture(u_tex, uv + vec2( o.x,  o.y)) * 0.071622;
  sum += texture(u_tex, uv + vec2(-o.x,  o.y)) * 0.071622;
  sum += texture(u_tex, uv + vec2( o.x, -o.y)) * 0.071622;
  sum += texture(u_tex, uv + vec2(-o.x, -o.y)) * 0.071622;
  return sum;
}

void main() {
  vec4 px = u_blur > 0.05 ? sampleBlur(v_uv, u_blur) : texture(u_tex, v_uv);
  vec3 col = px.rgb;
  float alpha = px.a;

  // Unsharp mask (3x3 Laplacian sharpen)
  if (u_sharpen > 0.01) {
    vec3 n = texture(u_tex, v_uv + vec2(0.0, -u_texel.y)).rgb;
    vec3 s = texture(u_tex, v_uv + vec2(0.0,  u_texel.y)).rgb;
    vec3 e = texture(u_tex, v_uv + vec2( u_texel.x, 0.0)).rgb;
    vec3 w = texture(u_tex, v_uv + vec2(-u_texel.x, 0.0)).rgb;
    col = col + (col * 4.0 - n - s - e - w) * (u_sharpen * 0.55);
  }

  // Chroma key (YCbCr distance + edge spill suppression)
  if (u_chromaOn == 1) {
    vec3 ycc = rgb2ycbcr(col);
    vec3 keyYcc = rgb2ycbcr(u_chromaKey);
    float dist = distance(ycc.yz, keyYcc.yz);
    float mask = smoothstep(u_chromaSim, u_chromaSim + max(0.005, u_chromaSmooth), dist);
    alpha *= mask;
    float spill = 1.0 - smoothstep(u_chromaSim, u_chromaSim + max(0.05, u_chromaSmooth * 2.5), dist);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(luma), spill * 0.65);
  }

  // Exposure (stops)
  if (abs(u_exposure) > 0.001) col *= pow(2.0, u_exposure * 1.5);

  // Shadows & Highlights tone recovery
  if (abs(u_shadows) > 0.001 || abs(u_highlights) > 0.001) {
    float lum = dot(clamp(col, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
    float sMask = pow(1.0 - lum, 2.0);
    float hMask = pow(lum, 2.0);
    col += u_shadows * 0.35 * sMask;
    col += u_highlights * 0.35 * hMask;
  }

  // Temperature (warm/cool) & Tint (green/magenta)
  col.r += u_temp * 0.14;
  col.b -= u_temp * 0.14;
  col.g -= u_tint * 0.12;
  col.r += u_tint * 0.06;
  col.b += u_tint * 0.06;

  // Brightness & Contrast
  col *= u_brightness;
  col = (col - 0.5) * u_contrast + 0.5;

  // Saturation (Rec.709)
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, u_saturation);

  // Hue rotation
  if (abs(u_hue) > 0.001) col = hueRotate(col, u_hue);

  // Vignette
  if (u_vignette > 0.001) {
    float d = length((v_uv - 0.5) * 1.42);
    col *= 1.0 - smoothstep(0.45, 1.15, d) * u_vignette * 0.85;
  }

  outColor = vec4(clamp(col, 0.0, 1.0), alpha);
}`;

const FS_TRANSITION = `#version 300 es
precision highp float;
uniform sampler2D u_from;
uniform sampler2D u_to;
uniform float u_p;
uniform int u_mode; // 0=zoom-blur, 1=whip-left, 2=whip-right, 3=blur-dissolve, 4=glitch, 5=radial-wipe
in vec2 v_uv;
out vec4 outColor;

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

vec4 zoomBlur(sampler2D tex, vec2 uv, float strength) {
  vec4 acc = vec4(0.0);
  float tot = 0.0;
  float jitter = hash(uv + u_p) * 0.04;
  for (int i = 0; i < 10; i++) {
    float f = (float(i) + jitter) / 10.0;
    float w = 4.0 * (f - f * f) + 0.1;
    acc += texture(tex, mix(uv, vec2(0.5), f * strength)) * w;
    tot += w;
  }
  return acc / tot;
}

vec4 dirBlur(sampler2D tex, vec2 uv, vec2 dir) {
  vec4 acc = vec4(0.0);
  for (int i = -4; i <= 4; i++) acc += texture(tex, clamp(uv + dir * float(i) * 0.25, 0.0, 1.0));
  return acc / 9.0;
}

void main() {
  float env = sin(u_p * 3.14159265);
  float blend = smoothstep(0.0, 1.0, u_p);

  if (u_mode == 0) { // Zoom Blur
    vec4 a = zoomBlur(u_from, v_uv, env * 0.42);
    vec4 b = zoomBlur(u_to, v_uv, env * 0.42);
    outColor = mix(a, b, blend);
  } else if (u_mode == 1 || u_mode == 2) { // Whip Pan Left / Right with motion blur
    float dir = u_mode == 1 ? 1.0 : -1.0;
    vec2 uvA = v_uv + vec2(dir * blend, 0.0);
    vec2 uvB = v_uv + vec2(dir * (blend - 1.0), 0.0);
    vec2 blurV = vec2(env * 0.08 * dir, 0.0);
    bool showA = uvA.x >= 0.0 && uvA.x <= 1.0;
    outColor = showA ? dirBlur(u_from, uvA, blurV) : dirBlur(u_to, uvB, blurV);
  } else if (u_mode == 3) { // Dreamy Blur Dissolve
    vec2 d1 = vec2(env * 0.022, 0.0);
    vec2 d2 = vec2(0.0, env * 0.022);
    vec4 a = (dirBlur(u_from, v_uv, d1) + dirBlur(u_from, v_uv, d2)) * 0.5;
    vec4 b = (dirBlur(u_to, v_uv, d1) + dirBlur(u_to, v_uv, d2)) * 0.5;
    outColor = mix(a, b, blend);
  } else if (u_mode == 4) { // Glitch RGB split + slice jitter
    float band = floor(v_uv.y * 18.0);
    float shift = (hash(vec2(band, floor(u_p * 24.0))) - 0.5) * 0.14 * env;
    vec2 uv = vec2(fract(v_uv.x + shift), v_uv.y);
    float rgb = 0.025 * env;
    vec4 a = vec4(texture(u_from, uv + vec2(rgb, 0.0)).r, texture(u_from, uv).g, texture(u_from, uv - vec2(rgb, 0.0)).b, 1.0);
    vec4 b = vec4(texture(u_to, uv - vec2(rgb, 0.0)).r, texture(u_to, uv).g, texture(u_to, uv + vec2(rgb, 0.0)).b, 1.0);
    outColor = mix(a, b, step(0.5, u_p + (hash(vec2(band, 1.0)) - 0.5) * 0.35 * env));
  } else { // Radial Wipe (Clock)
    vec2 d = v_uv - 0.5;
    float ang = (atan(d.y, d.x) + 3.14159265) / 6.2831853;
    float edge = smoothstep(u_p - 0.02, u_p + 0.02, ang);
    outColor = mix(texture(u_to, v_uv), texture(u_from, v_uv), edge);
  }
}`;

export const GPU_TRANSITION_MODES = {
  "zoom-blur": 0,
  "whip-left": 1,
  "whip-right": 2,
  "blur-dissolve": 3,
  glitch: 4,
  "radial-wipe": 5,
};

export const isGpuTransition = (type) => type in GPU_TRANSITION_MODES;

function buildProgram(gl, vsSrc, fsSrc) {
  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`WebGL2 shader error: ${log}`);
    }
    return sh;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("WebGL2 link failed");
  return prog;
}

function makeTex(gl) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return { tex, w: 0, h: 0 };
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "#00b140");
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0.694, 0.251];
}

export class GlProcessor {
  #canvas = null;
  #gl = null;
  #progFilter = null;
  #progTrans = null;
  #texA = null;
  #texB = null;
  #videoStage = null;
  #fLoc = {};
  #tLoc = {};
  #ready = false;

  constructor() {
    this.#init();
  }

  get available() { return this.#ready; }
  get canvas() { return this.#canvas; }

  #init() {
    try {
      // Use a regular HTMLCanvasElement on the main thread (avoids Firefox OffscreenCanvas -> 2D drawImage black-frame quirks)
      const c = typeof document !== "undefined" ? document.createElement("canvas") : new OffscreenCanvas(2, 2);
      const gl = c.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
      if (!gl) return;

      c.addEventListener?.("webglcontextlost", (e) => { e.preventDefault(); this.#ready = false; });
      c.addEventListener?.("webglcontextrestored", () => this.#init());

      const progFilter = buildProgram(gl, VS, FS_FILTER);
      const progTrans = buildProgram(gl, VS, FS_TRANSITION);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const filterUniforms = [
        "u_tex", "u_texel", "u_exposure", "u_shadows", "u_highlights",
        "u_brightness", "u_contrast", "u_saturation", "u_hue",
        "u_temp", "u_tint", "u_sharpen", "u_blur", "u_vignette",
        "u_chromaOn", "u_chromaKey", "u_chromaSim", "u_chromaSmooth",
      ];
      for (const n of filterUniforms) this.#fLoc[n] = gl.getUniformLocation(progFilter, n);
      for (const n of ["u_from", "u_to", "u_p", "u_mode"]) this.#tLoc[n] = gl.getUniformLocation(progTrans, n);

      this.#canvas = c;
      this.#gl = gl;
      this.#progFilter = progFilter;
      this.#progTrans = progTrans;
      this.#texA = makeTex(gl);
      this.#texB = makeTex(gl);
      this.#ready = true;
    } catch {
      this.#ready = false;
    }
  }

  #upload(slot, unit, src) {
    if (!src) return null;
    if (src.tagName === "VIDEO" && src.readyState < 2) return null;
    const sw = src.videoWidth || src.naturalWidth || src.width || 0;
    const sh = src.videoHeight || src.naturalHeight || src.height || 0;
    if (!sw || !sh) return null;

    // Stage HTMLVideoElement through a 2D canvas so MP4 rotation metadata (e.g. portrait phone videos)
    // is always applied identically before WebGL2 upload (Firefox's texImage2D(video) ignores rotation!).
    let uploadSrc = src;
    if (src.tagName === "VIDEO") {
      if (!this.#videoStage) {
        this.#videoStage = typeof document !== "undefined" ? document.createElement("canvas") : new OffscreenCanvas(sw, sh);
      }
      if (this.#videoStage.width !== sw || this.#videoStage.height !== sh) {
        this.#videoStage.width = sw;
        this.#videoStage.height = sh;
      }
      this.#videoStage.getContext("2d", { alpha: false }).drawImage(src, 0, 0, sw, sh);
      uploadSrc = this.#videoStage;
    }

    const gl = this.#gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, slot.tex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, uploadSrc);
      return { sw, sh };
    } catch {
      return null;
    }
  }

  #resize(w, h) {
    if (this.#canvas.width !== w || this.#canvas.height !== h) {
      this.#canvas.width = w;
      this.#canvas.height = h;
      this.#gl.viewport(0, 0, w, h);
    }
  }

  /** Run single-pass GPU filter + chroma key on a video/image/canvas source. */
  process(src, color, chroma) {
    if (!this.#ready || this.#gl.isContextLost()) return null;
    const dim = this.#upload(this.#texA, 0, src);
    if (!dim) return null;

    const gl = this.#gl;
    this.#resize(dim.sw, dim.sh);
    gl.useProgram(this.#progFilter);

    const c = color || {};
    const ch = chroma || {};
    const L = this.#fLoc;
    gl.uniform1i(L.u_tex, 0);
    gl.uniform2f(L.u_texel, 1 / dim.sw, 1 / dim.sh);
    gl.uniform1f(L.u_exposure, (c.exposure ?? 0) / 100);
    gl.uniform1f(L.u_shadows, (c.shadows ?? 0) / 100);
    gl.uniform1f(L.u_highlights, (c.highlights ?? 0) / 100);
    gl.uniform1f(L.u_brightness, (c.brightness ?? 100) / 100);
    gl.uniform1f(L.u_contrast, (c.contrast ?? 100) / 100);
    gl.uniform1f(L.u_saturation, (c.saturation ?? 100) / 100);
    gl.uniform1f(L.u_hue, ((c.hue ?? 0) * Math.PI) / 180);
    gl.uniform1f(L.u_temp, (c.temperature ?? 0) / 100);
    gl.uniform1f(L.u_tint, (c.tint ?? 0) / 100);
    gl.uniform1f(L.u_sharpen, (c.sharpen ?? 0) / 100);
    gl.uniform1f(L.u_blur, c.blur ?? 0);
    gl.uniform1f(L.u_vignette, (c.vignette ?? 0) / 100);

    gl.uniform1i(L.u_chromaOn, ch.enabled ? 1 : 0);
    if (ch.enabled) {
      const [r, g, b] = hexToRgb(ch.color);
      gl.uniform3f(L.u_chromaKey, r, g, b);
      gl.uniform1f(L.u_chromaSim, ch.similarity ?? 0.32);
      gl.uniform1f(L.u_chromaSmooth, ch.smoothness ?? 0.12);
    }

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.#canvas;
  }

  /** Run dual-texture GPU transition between outgoing `srcFrom` and incoming `srcTo` at progress `p` (0..1). */
  transition(srcFrom, srcTo, type, progress, outW, outH) {
    if (!this.#ready || this.#gl.isContextLost() || !(type in GPU_TRANSITION_MODES)) return null;
    if (!this.#upload(this.#texA, 0, srcFrom) || !this.#upload(this.#texB, 1, srcTo)) return null;

    const gl = this.#gl;
    this.#resize(outW, outH);
    gl.useProgram(this.#progTrans);
    gl.uniform1i(this.#tLoc.u_from, 0);
    gl.uniform1i(this.#tLoc.u_to, 1);
    gl.uniform1f(this.#tLoc.u_p, Math.max(0, Math.min(1, progress)));
    gl.uniform1i(this.#tLoc.u_mode, GPU_TRANSITION_MODES[type]);

    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return this.#canvas;
  }
}

/** True when a clip has any non-default GPU color/effect/chroma-key active. */
export function needsGpuPass(color, chroma) {
  if (chroma?.enabled) return true;
  if (!color) return false;
  return (color.brightness ?? 100) !== 100 ||
    (color.contrast ?? 100) !== 100 ||
    (color.saturation ?? 100) !== 100 ||
    !!color.exposure || !!color.shadows || !!color.highlights ||
    !!color.hue || !!color.temperature || !!color.tint ||
    !!color.sharpen || !!color.blur || !!color.vignette;
}

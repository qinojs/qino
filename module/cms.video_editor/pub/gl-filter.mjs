// Single-pass WebGL2 GPU image processor for video/image clips:
// brightness, contrast, saturation, hue, temperature, tint, sharpen, blur, vignette, and chroma key.

const VS = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision mediump float;
uniform sampler2D u_tex;
uniform vec2 u_texel;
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
  float y  = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b;
  float cr = 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return vec3(y, cb, cr);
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

  // Chroma key (YCbCr distance + green/key spill suppression)
  if (u_chromaOn == 1) {
    vec3 ycc = rgb2ycbcr(col);
    vec3 keyYcc = rgb2ycbcr(u_chromaKey);
    float dist = distance(ycc.yz, keyYcc.yz);
    float mask = smoothstep(u_chromaSim, u_chromaSim + max(0.005, u_chromaSmooth), dist);
    alpha *= mask;
    // Desaturate edge spill near key color
    float spill = 1.0 - smoothstep(u_chromaSim, u_chromaSim + max(0.05, u_chromaSmooth * 2.5), dist);
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(col, vec3(luma), spill * 0.65);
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
    float d = length((v_uv - 0.5) * vec2(1.42, 1.42));
    col *= 1.0 - smoothstep(0.45, 1.15, d) * u_vignette * 0.85;
  }

  outColor = vec4(clamp(col, 0.0, 1.0), alpha);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`WebGL2 shader error: ${log}`);
  }
  return sh;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "#00b140");
  return m ? [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255] : [0, 0.694, 0.251];
}

export class GlProcessor {
  #canvas = null;
  #gl = null;
  #prog = null;
  #tex = null;
  #texW = 0;
  #texH = 0;
  #loc = {};
  #ready = false;

  constructor() {
    this.#init();
  }

  get available() { return this.#ready; }
  get canvas() { return this.#canvas; }

  #init() {
    try {
      const c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(2, 2) : document.createElement("canvas");
      const gl = c.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true });
      if (!gl) return;

      const prog = gl.createProgram();
      const vs = compile(gl, gl.VERTEX_SHADER, VS);
      const fs = compile(gl, gl.FRAGMENT_SHADER, FS);
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

      gl.useProgram(prog);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const posLoc = gl.getAttribLocation(prog, "a_pos");
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const names = [
        "u_texel", "u_brightness", "u_contrast", "u_saturation", "u_hue",
        "u_temp", "u_tint", "u_sharpen", "u_blur", "u_vignette",
        "u_chromaOn", "u_chromaKey", "u_chromaSim", "u_chromaSmooth",
      ];
      for (const n of names) this.#loc[n] = gl.getUniformLocation(prog, n);

      this.#canvas = c;
      this.#gl = gl;
      this.#prog = prog;
      this.#tex = tex;
      this.#ready = true;
    } catch {
      this.#ready = false;
    }
  }

  /** Run single-pass GPU filter + chroma key on a video/image/canvas source. Returns the GPU canvas. */
  process(src, color, chroma) {
    if (!this.#ready || this.#gl.isContextLost()) return null;
    const sw = src.videoWidth || src.naturalWidth || src.width || 0;
    const sh = src.videoHeight || src.naturalHeight || src.height || 0;
    if (!sw || !sh) return null;

    const gl = this.#gl;
    if (this.#canvas.width !== sw || this.#canvas.height !== sh) {
      this.#canvas.width = sw;
      this.#canvas.height = sh;
      gl.viewport(0, 0, sw, sh);
    }

    gl.bindTexture(gl.TEXTURE_2D, this.#tex);
    try {
      // Reuse allocated GPU texture storage when dimensions are unchanged (avoids per-frame GPU malloc)
      if (this.#texW === sw && this.#texH === sh) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, src);
      } else {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        this.#texW = sw;
        this.#texH = sh;
      }
    } catch {
      return null;
    }

    const c = color || {};
    const ch = chroma || {};
    const L = this.#loc;
    gl.uniform2f(L.u_texel, 1 / sw, 1 / sh);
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
}

/** True when a clip has any non-default GPU color/effect/chroma-key active. */
export function needsGpuPass(color, chroma) {
  if (chroma?.enabled) return true;
  if (!color) return false;
  return (color.brightness ?? 100) !== 100 ||
    (color.contrast ?? 100) !== 100 ||
    (color.saturation ?? 100) !== 100 ||
    !!color.hue || !!color.temperature || !!color.tint ||
    !!color.sharpen || !!color.blur || !!color.vignette;
}

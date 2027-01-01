// Colors out of a logo, and palettes out of colors. In oklch, where equal numbers look equally light.

/** "#rrggbb" → [lightness 0–1, chroma, hue in degrees] */
export const toOklch = (hex) => oklch(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));

function oklch(...rgb) {
  const [r, g, b] = rgb.map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}

/** The nearest color a screen can show: lightness and hue stay, chroma gives way. */
export function toHex(L, C, h) {
  for (let c = C;; c -= .004) {
    const rgb = linear(L, Math.max(c, 0), h);
    if (c <= 0 || rgb.every((v) => v > -.001 && v < 1.001))
      return "#" + rgb.map((v) => Math.min(Math.max(v, 0), 1))
        .map((v) => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, "0")).join("");
  }
}

function linear(L, C, h) {
  const a = C * Math.cos(h * Math.PI / 180), b = C * Math.sin(h * Math.PI / 180);
  const l = (L + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (L - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.707614701 * s,
  ];
}

const apart = (a, b) => Math.abs((a - b + 540) % 360 - 180);

/** Up to two colors that make out a picture, the more telling first. A grey logo gives its ink.
 * @param {ArrayLike<number>} rgba */
export function dominant(rgba) {
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 })), ink = { weight: 0, r: 0, g: 0, b: 0 };
  const add = (to, weight, r, g, b) => { to.weight += weight; to.r += r * weight; to.g += g * weight; to.b += b * weight; };
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const [l, c, h] = oklch(r, g, b);
    if (c > .05) add(hues[Math.floor(h / 15) % 24], c, r, g, b);
    else if (l < .6) add(ink, 1, r, g, b);
  }
  const mean = ({ weight, r, g, b }) => hex(r / weight, g / weight, b / weight);
  const found = hues.filter((hue) => hue.weight).sort((a, b) => b.weight - a.weight);
  if (!found.length) return ink.weight ? [mean(ink)] : [];
  const first = mean(found[0]);
  const second = found.slice(1).find((hue) => hue.weight > found[0].weight * .04 && apart(toOklch(mean(hue))[2], toOklch(first)[2]) > 30);
  return second ? [first, mean(second)] : [first];
}
/** Mostly dark: such a logo is lost on a dark page. @param {ArrayLike<number>} rgba */
export function isDark(rgba) {
  let all = 0, dark = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 128) continue;
    all++;
    if (oklch(rgba[i], rgba[i + 1], rgba[i + 2])[0] < .5) dark++;
  }
  return dark > all / 3;
}
/** The same to the eye: pictures are read a little differently by every browser. */
export const alike = (a, b) => [1, 3, 5].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) < 8);
export const hex = (...rgb) => "#" + rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

/** Palettes around one color or two. Text and links are not in them: the CSS derives readable ones. */
export function palettes(main, second) {
  const [l, c, h] = toOklch(main), grey = c < .03;
  const tone = (L, C, hue = h) => toHex(L, grey && hue === h ? Math.min(c, C) : C, hue);
  const accent = second ?? (grey ? main : tone(Math.min(Math.max(l, .55), .7), Math.max(c, .12), h + 150));
  const on = (backgroundColor, primaryColor = main, accentColor = accent) => ({ primaryColor, accentColor, backgroundColor });
  return {
    clear: on("#ffffff"),
    tinted: on(tone(.975, .01)),
    warm: on("#faf6f0"),
    strong: on(tone(.93, .045)),
    swapped: on(tone(.98, .006, toOklch(accent)[2]), accent, main),
  };
}

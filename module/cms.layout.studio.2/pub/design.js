// Everything that can be set, shared by server, browser and the AI: all three fill in the same form.
// A list is a choice, the first is the default: a data attribute on #container. A number is a variable: [least, most, default, unit].
export const OPTIONS = {
  scheme: ["light", "dark", "auto"], // auto: as the visitor's device
  brand: ["both", "logo"],

  size: [.9, 1.3, 1.05, "rem"],
  scale: [1.1, 1.6, 1.3, ""],
  weight: [200, 900, 650, ""],
  spacing: [-.06, .12, -.02, "em"],
  leading: [1.25, 1.9, 1.55, ""],
  caps: ["no", "yes"],

  width: [46, 110, 72, "rem"],
  gap: [.5, 2, 1, "rem"],
  space: [1.5, 9, 4.5, "rem"],

  radius: [0, 2, .4, "rem"],
  round: [0, 3, .4, "rem"],
  line: [1, 6, 1, "px"],
  shadow: [0, 1, .3, ""],

  head: ["plain", "tint", "color", "dark"],
  headline: ["yes", "no"],
  headwidth: [46, 160, 72, "rem"],
  headspace: [.4, 3, 1.2, "rem"],
  logo: [1.5, 9, 2.75, "rem"],
  stick: ["no", "yes"], // float and side always stay in view

  nav: ["top", "center", "side", "float", "menu"],
  mark: ["line", "pill", "bold", "color"],
  letters: ["no", "yes"],

  foot: ["plain", "tint", "color", "dark"],
  footer: ["row", "center", "column"],
  footspace: [1, 9, 2.25, "rem"],
  up: ["no", "yes"],

  button: ["filled", "outline", "soft", "line"],
  field: ["box", "filled", "line"],
  table: ["lines", "stripes", "grid", "plain"],
  card: ["outline", "shadow", "tint", "plain"],

  ink: ["any", "dark"], // what the logo is drawn in, read from it: a dark one gets a plate on dark pages
};
/** Layers, each builds on the one above. */
export const LAYERS = { base: ["colors", "type", "space"], frame: ["header", "nav", "footer"], elements: ["shape", "controls", "surfaces"] };
/** What belongs together in the bar. Colors, fonts and the logo have controls of their own. */
export const GROUPS = {
  colors: ["scheme"],
  type: ["size", "scale", "weight", "spacing", "leading", "caps"],
  space: ["width", "gap", "space"],
  shape: ["radius", "round", "line", "shadow"],
  header: ["head", "headline", "headwidth", "headspace", "logo", "brand", "stick"],
  nav: ["nav", "mark", "letters"],
  footer: ["foot", "footer", "footspace", "up"],
  controls: ["button", "field"],
  surfaces: ["card", "table"],
};
export const COLORS = { primaryColor: "--color", accentColor: "--accent", backgroundColor: "--color-bg" };
/** Keys of fonts.json; empty: text has the identity's font, the others the one before. */
export const FONTS = { text: "--font-text", heading: "--font-heading", title: "--font-title" };

export const isChoice = (key) => typeof OPTIONS[key][0] === "string";

/** Only what can be set, the rest as default.
 * @param {Record<string, unknown> | null} values @param {Record<string, string>} fonts fonts.json
 * @returns {Record<string, string | number>} */
export const design = (values, fonts) => Object.fromEntries([
  ...Object.entries(OPTIONS).map(([key, list]) => {
    const value = values?.[key];
    if (isChoice(key)) return [key, list.includes(String(value)) ? String(value) : list[0]];
    const number = value === "" || value == null ? NaN : Number(value);
    return [key, Number.isFinite(number) ? Math.min(Math.max(number, list[0]), list[1]) : list[2]];
  }),
  ...Object.keys(FONTS).map((key) => [key, Object.hasOwn(fonts, String(values?.[key])) ? String(values?.[key]) : ""]),
]);

/** Numbers and fonts as CSS variables; "initial" counts as not set.
 * @param {Record<string, string | number>} chosen @param {Record<string, string>} fonts @returns {[string, string][]} */
export const variables = (chosen, fonts) => [
  ...Object.keys(OPTIONS).filter((key) => !isChoice(key)).map((key) => ["--set-" + key, chosen[key] + OPTIONS[key][3]]),
  ["--studio-ui-font", chosen.text && !textFont(fonts[chosen.text]) ? "system-ui" : "initial"],
  ...Object.entries(FONTS).map(([key, name]) => {
    const font = chosen[key], info = fonts[font];
    return [name, info ? `"${family(font, info)}", ${GENERIC[info[0]] ?? "sans-serif"}` : "initial"];
  }),
];

/** Main colors to start from. */
export const HUES = ["#2f5d50", "#4c8a3f", "#76753a", "#1b7a78", "#2f8fc4", "#1f5fd1", "#1d3557", "#6b3fa0",
  "#9b2c5c", "#d6538c", "#c22f2f", "#b85a38", "#dd7420", "#c98a1b", "#6f4e37", "#1d1f24"];

// ── fonts.json: the Google fonts as Fontsource packages them, name → kind and cut
//    kind: s sans, r serif, d display, h handwriting, m mono; cut: v variable, b regular and bold, else regular only;
//    then * for the ones to recommend
export const FONT_CDN = ["https://cdn.jsdelivr.net/npm/@fontsource-variable/", "https://cdn.jsdelivr.net/npm/@fontsource/"];
const GENERIC = { r: "serif", h: "cursive", m: "monospace" };
const source = (font, info) => FONT_CDN[info[1] === "v" ? 0 : 1] + font.toLowerCase().replaceAll(" ", "-") + "@5/";
export const family = (font, info) => info[1] === "v" ? font + " Variable" : font;

/** The stylesheets of a font. */
export const sheets = (font, info) => (info[1] === "v" ? ["index"] : info[1] === "b" ? ["400", "700"] : ["400"]).map((cut) => source(font, info) + cut + ".css");

/** Files to draw it with at once, latin only: [url, weight]. */
export const samples = (font, info) => (info[1] === "v" ? ["wght"] : info[1] === "b" ? ["400", "700"] : ["400"]).map((cut) => [
  `${source(font, info)}files/${font.toLowerCase().replaceAll(" ", "-")}-latin-${cut}-normal.woff2`,
  cut === "wght" ? "100 900" : cut,
]);

// Display fonts include barcodes and placeholders. Keep navigation and legal links readable.
export const textFont = (info) => /^[rsm]/.test(info);

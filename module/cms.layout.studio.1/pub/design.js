// What can be chosen, shared by server and browser; the first of each is the default. Each choice is a data
// attribute on #container and everything else is CSS (main.css): that is why a click shows at once.
export const CHOICES = {
  nav: ["top", "center", "side", "float", "menu"],
  stick: ["no", "yes"], // float and side always stay in view
  scheme: ["light", "dark", "auto"], // auto: as the visitor's device
  width: ["normal", "narrow", "wide", "full"],
  brand: ["both", "logo"],
  ink: ["any", "dark"], // what the logo is drawn in, read from it: a dark one gets a plate on dark pages
  mark: ["line", "fill", "plain"], // the page one is on, in the navigation
  head: ["plain", "line", "tint", "fill"],
  foot: ["plain", "tint", "fill"],
  size: ["normal", "quiet", "loud"],
  weight: ["normal", "light", "bold"],
  caps: ["no", "yes"], // headings in capitals
  read: ["normal", "small", "large"], // size of the text
  align: ["start", "center"],
  button: ["fill", "line"],
  shape: ["soft", "square", "round"],
  space: ["normal", "compact", "airy"],
};

/** The fonts: keys of fonts.json; empty is the identity's font, else the device's. */
const FONTS = { text: "--font-text", heading: "--font-heading" };

/** Pairs that go well together: headings, then text. */
export const PAIRS = {
  brand: ["", ""],
  clear: ["Hanken Grotesk", "Hanken Grotesk"],
  soft: ["Nunito", "Nunito"],
  elegant: ["Playfair Display", "Inter"],
  classic: ["Source Serif 4", "Source Serif 4"],
  technical: ["Space Grotesk", "Inter"],
  playful: ["Fredoka", "Nunito"],
  handmade: ["Caveat", "Nunito"],
  graceful: ["Cormorant Garamond", "Jost"],
  rustic: ["Fraunces", "Source Sans 3"],
  poster: ["Bebas Neue", "Barlow"],
};

/** Main colors to start from. */
export const HUES = {
  forest: "#2f5d50", leaf: "#4c8a3f", olive: "#76753a", teal: "#1b7a78", sky: "#2f8fc4", blue: "#1f5fd1", navy: "#1d3557", violet: "#6b3fa0",
  berry: "#9b2c5c", pink: "#d6538c", red: "#c22f2f", terracotta: "#b85a38", orange: "#dd7420", honey: "#c98a1b", brown: "#6f4e37", black: "#1d1f24",
};

export const COLORS = { primaryColor: "--color", accentColor: "--accent", backgroundColor: "--color-bg" };

/** Only known choices, the rest as default.
 * @param {Record<string, unknown> | null} values @param {Record<string, string>} fonts fonts.json
 * @returns {Record<string, string>} */
export const design = (values, fonts) => Object.fromEntries([
  ...Object.entries(CHOICES).map(([key, list]) => [key, list.includes(String(values?.[key])) ? String(values?.[key]) : list[0]]),
  ...Object.keys(FONTS).map((key) => [key, Object.hasOwn(fonts, String(values?.[key])) ? String(values?.[key]) : ""]),
]);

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

/** The chosen fonts as CSS variables; "initial" counts as not set.
 * @param {Record<string, string>} chosen @param {Record<string, string>} fonts @returns {[string, string][]} */
export const fontVars = (chosen, fonts) => Object.entries(FONTS).map(([key, name]) => {
  const font = chosen[key], info = fonts[font];
  return [name, info ? `"${family(font, info)}", ${GENERIC[info[0]] ?? "sans-serif"}` : "initial"];
});

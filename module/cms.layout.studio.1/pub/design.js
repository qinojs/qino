import { BACKS } from "./backs.js";

// What can be chosen, shared by server and browser: one of each, the first is the default. Each choice is a data
// attribute on #container and everything else is CSS (main.css): that is why a click shows at once.
export const CHOICES = {
  nav: ["top", "center", "side", "float", "menu"],
  stick: ["no", "yes"], // float and side always stay in view
  scheme: ["light", "dark", "auto"], // auto: as the visitor's device
  contrast: ["normal", "soft", "strong"], // how far u2's steps reach toward white and black
  width: ["normal", "narrow", "wide", "full"],
  brand: ["both", "logo"],
  ink: ["any", "dark"], // what the logo is drawn in, read from it: a dark one gets a plate on dark pages
  strength: ["normal", "soft", "strong"], // of what is behind the page
  scale: ["normal", "small", "large"], // of its patterns
  size: ["normal", "quiet", "loud"],
  weight: ["normal", "light", "bold"],
  caps: ["no", "yes"], // headings in capitals
  read: ["normal", "small", "large"], // size of the text
  align: ["start", "center"],
  button: ["fill", "line"],
  control: ["normal", "small", "large"], // size of buttons and fields
  shape: ["soft", "square", "round"],
  space: ["normal", "compact", "airy"],
  tall: ["no", "yes"], // it fills the screen, on the home page
  motion: ["no", "yes"], // sections appear softly
  up: ["no", "yes"], // a button to the top
};

/** Of these any number, stored as words in one attribute; none is plain. */
export const MANY = {
  mark: ["line", "fill", "bold"], // the page one is on, in the navigation
  head: ["line", "tint", "fill", "shadow", "blur"], // blur: the page shows through, so it stays in view
  foot: ["line", "tint", "fill", "shadow", "blur"],
  card: ["line", "tint", "lift"], // entries of a list
  field: ["line", "tint", "bold"], // to fill in
  back: BACKS, // behind the page
  hero: ["fade", "tint", "fill"], // the first section, where it has the title of the page
  accent: ["color", "fade", "marker", "line"], // of the headings
  band: ["line", "tint", "slant"], // how sections are told apart
  picture: ["shadow", "frame", "tilt", "mono"],
};
const START = { mark: "line", foot: "line" };
/** The few that can't be together: both color the same thing. */
const EITHER = { head: ["tint", "fill"], foot: ["tint", "fill"], hero: ["tint", "fill"], accent: ["color", "fade"] };

/** What goes together, for a design by chance: one of each. */
const CHANCE = {
  contrast: ["normal", "normal", "normal", "soft", "strong"], nav: ["top", "top", "center", "float", "side"], head: ["", "", "line", "tint", "line tint", "shadow", "blur", "shadow blur"], foot: ["line", "tint", "fill"], mark: ["line", "fill", "bold", "line bold"],
  size: ["normal", "loud", "loud"], shape: ["square", "soft", "round"], button: ["fill", "fill", "line"], field: ["", "", "line", "tint", "line tint", "bold"], align: ["start", "start", "center"],
  card: ["line", "tint", "lift", "tint lift", "line tint"], back: [...Array(10).fill(""), ...BACKS, "glow dots", "glow grid", "dawn waves"], strength: ["normal", "normal", "normal", "soft", "soft", "strong"], scale: ["normal", "normal", "small", "large"], hero: ["", "fade", "tint", "fill", "fade fill"], tall: ["no", "yes"],
  accent: ["", "color", "fade", "marker", "line", "color line"], band: ["", "", "tint", "tint slant"], picture: ["", "shadow", "frame", "tilt", "shadow frame"], scheme: ["light", "light", "light", "dark"],
};
const any = (list) => list[Math.floor(Math.random() * list.length)];

/** @returns {{ design: Record<string, string>, color: string, palette: string }} */
export const chance = () => {
  const [heading, text] = any(Object.values(PAIRS).slice(1)), design = Object.fromEntries(Object.entries(CHANCE).map(([key, list]) => [key, any(list)]));
  if (design.back) design.band = ""; // one or the other, both are too much
  return { design: { ...design, heading, text }, color: any(Object.values(HUES)), palette: any(["clear", "tinted", "warm", "strong"]) };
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

/** @param {unknown} value */
export const words = (value) => String(value ?? "").split(" ").filter(Boolean);

/** A word more in one of MANY; what can't be together with it goes. @param {string} key @param {string} value @param {string} word */
export const add = (key, value, word) => {
  const others = EITHER[key]?.includes(word) ? EITHER[key] : [];
  return MANY[key].filter((w) => w === word || words(value).includes(w) && !others.includes(w)).join(" ");
};

/** Only known choices, the rest as default.
 * @param {Record<string, unknown> | null} values @param {Record<string, string>} fonts fonts.json
 * @returns {Record<string, string>} */
export const design = (values, fonts) => Object.fromEntries([
  ...Object.entries(CHOICES).map(([key, list]) => [key, list.includes(String(values?.[key])) ? String(values?.[key]) : list[0]]),
  ...Object.entries(MANY).map(([key, list]) => [key, values?.[key] == null ? START[key] ?? "" : list.filter((word) => words(values[key]).includes(word)).join(" ")]),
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

/** Sites with saved choices keep them. For new sites these decisions belong to the sheet. */
export const DECORATION = ["size", "weight", "caps", "read", "align", "space", "hero", "tall", "accent", "band", "card", "picture", "motion"];
export const simple = (stored) => !DECORATION.some(key => Object.hasOwn(stored ?? {}, key));
export const basics = (values) => Object.fromEntries(Object.entries(values).filter(([key]) => !DECORATION.includes(key)));

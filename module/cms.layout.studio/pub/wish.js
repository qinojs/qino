// A wish in words becomes choices: a model answers one question per aspect of the design, and the likeliest
// answers become up to three suggestions. It never invents a value, it only weighs the ones that are here.
import { PAIRS } from "./design.js";

/** Main colors to choose from: what each is called, and what it is. */
const HUES = {
  forest: "#2f5d50", leaf: "#4c8a3f", olive: "#76753a", teal: "#1b7a78", sky: "#2f8fc4", blue: "#1f5fd1", navy: "#1d3557", violet: "#6b3fa0",
  berry: "#9b2c5c", pink: "#d6538c", red: "#c22f2f", terracotta: "#b85a38", orange: "#dd7420", honey: "#c98a1b", brown: "#6f4e37", black: "#1d1f24",
};
/** Beside the pairs of the bar, for what they can't say. */
const FONTS = {
  ...PAIRS,
  playful: ["Fredoka", "Nunito"],
  handmade: ["Caveat", "Nunito"],
  graceful: ["Cormorant Garamond", "Jost"],
  rustic: ["Fraunces", "Source Sans 3"],
  poster: ["Bebas Neue", "Barlow"],
};

/** Per aspect what it is about, a question, and what each answer means. Keys of CHOICES are stored as they are. */
export const ASPECTS = {
  color: ["a color, or the colors", "Which main color suits it best?", {
    forest: "dark forest green", leaf: "fresh leaf green", olive: "olive, sage", teal: "teal, turquoise", sky: "light sky blue", blue: "strong blue", navy: "dark navy blue",
    violet: "violet, purple", berry: "berry, burgundy, wine red", pink: "pink, rose", red: "signal red", terracotta: "terracotta, clay", orange: "orange", honey: "honey yellow, gold",
    brown: "brown, wood, coffee", black: "black, no color at all",
  }],
  palette: ["the background, or how warm, pale or colorful the page is", "How should color fill the page?", {
    clear: "white background, color only as accent", tinted: "background with a hint of the main color", warm: "warm cream-colored background", strong: "strongly colored background",
  }],
  fonts: ["the kind of font", "Which kind of font suits it best?", {
    brand: "the neutral default font of the device", clear: "clean modern sans serif", soft: "friendly rounded sans serif", elegant: "elegant high-contrast serif headings", classic: "classic bookish serif",
    technical: "technical, digital, geometric", playful: "playful, round, for children", handmade: "handwritten headings", graceful: "fine, graceful, luxurious serif", rustic: "rustic, characterful, old-style serif",
    poster: "loud narrow poster capitals",
  }],
  nav: ["the place of the menu or navigation", "Where should the menu be?", {
    top: "in the header at the top, the usual", center: "centered below a centered logo", side: "in a column at the left side of the page", float: "in a floating bar over the page", menu: "hidden behind a menu button",
  }],
  stick: ["whether the menu stays visible while scrolling", "Should the menu stay visible while scrolling?", { no: "it scrolls away", yes: "it stays visible" }],
  scheme: ["light or dark, bright or gloomy", "Should the page be light or dark?", { light: "light background", dark: "dark background", auto: "light or dark by the visitor's device" }],
  width: ["how wide or narrow the content is", "How wide should the content be?", { narrow: "narrow, like a book", normal: "medium", wide: "wide", full: "the full width of the screen" }],
  head: ["the header bar", "How should the bar at the very top, with logo and menu, be set apart? (Not the headings.)", { plain: "plain, no separation", line: "a fine line below it", fill: "filled with the main color" }],
  foot: ["the footer", "How should the footer, the very bottom of the page, be set apart?", { plain: "plain", fill: "filled with the main color" }],
  size: ["the size of the headings", "How big should headings be?", { quiet: "small, modest", normal: "medium", loud: "very large, loud" }],
  weight: ["how bold or thin the headings are", "How heavy should headings be?", { light: "thin, light", normal: "medium", bold: "bold, heavy" }],
  shape: ["corners, round or square", "Which corners should buttons and pictures have?", { square: "sharp, square", soft: "slightly rounded", round: "very round" }],
  space: ["empty space, how dense or airy the page is", "How much empty space should there be?", { compact: "little, compact", normal: "medium", airy: "a lot, airy, calm" }],
};
const ABOUT = "_asked";

/** What a model is asked about a wish. @param {string} wish @param {Record<string, string>} current the design in force */
export const ask = (wish, current) => ({
  content: `Design of a website now: ${Object.entries(current).filter(([key]) => key in ASPECTS).map(([key, value]) => `${key}: ${ASPECTS[key][2][value] ?? value}`).join("; ")}.\n` +
    `The owner writes: "${wish}"`,
  questions: Object.fromEntries([
    ["whole", { question: "Does the owner describe what the website is about or its overall mood, rather than asking for single changes?" }],
    ...Object.entries(ASPECTS).flatMap(([key, [about, question, options]]) => [
      [key, { question: `The design should follow what the owner writes. ${question}`, options }],
      [key + ABOUT, { question: `Does the owner say something about ${about}?` }],
    ]),
  ]),
});

const ASKED = .45; // from here on an aspect counts as asked for
const SURE = .7;
const MARGIN = .05;
const WHOLE = .6;
const CLOSE = .2; // a second or third answer is worth showing from this share of the best one on
const LEADING = ["color", "palette", "fonts"]; // they make the look: the best answer counts, however unsure

/** Up to three different suggestions, the likeliest first: choices that change, and how the colors do.
 * @param {Record<string, { probabilities: Record<string, number> }>} answers @param {Record<string, string>} current
 * @param {boolean} logo with one, its colors stay unless others are asked for
 * @returns {{ design: Record<string, string>, color?: string, palette?: string }[]} */
export function suggest(answers, current, logo) {
  const yes = (name) => answers[name].probabilities.yes, keys = Object.keys(ASPECTS);
  const whole = yes("whole") >= WHOLE, asked = keys.filter((key) => yes(key + ABOUT) >= ASKED);
  // a change: only what stands out, for models see a little of everything in a short wish
  const most = Math.max(...keys.map((key) => yes(key + ABOUT)));
  const meant = whole ? keys : keys.filter((key) => yes(key + ABOUT) > most - MARGIN);
  const pick = (key, rank) => {
    // a change was clearly asked for: what is there already is not meant, though models tend to keep it
    const change = !whole && yes(key + ABOUT) >= SURE;
    const ranked = Object.entries(answers[key].probabilities).filter(([value]) => !change || value !== current[key]).sort((a, b) => b[1] - a[1]), best = ranked[0];
    const [value, p] = ranked[rank] ?? best;
    return p >= best[1] * CLOSE ? value : best[0];
  };
  const one = (ranks) => {
    const design = {}, found = {};
    for (const key of meant) {
      if (key === "color" && logo && !asked.includes(key)) continue;
      const value = pick(key, ranks[key] ?? 0);
      if (key === "color") found.color = HUES[value];
      else if (key === "palette") found.palette = value;
      else if (key === "fonts") [design.heading, design.text] = FONTS[value];
      else if (ranks[key] || !whole || answers[key].probabilities[value] >= .5) design[key] = value;
    }
    return { design: Object.fromEntries(Object.entries(design).filter(([key, value]) => value !== current[key])), ...found };
  };
  const others = [{ color: 1, fonts: 1 }, { color: 2, palette: 1, fonts: 2, ...whole && !asked.includes("nav") && { nav: 1 } }]
    .map((ranks) => Object.fromEntries(Object.entries(ranks).filter(([key]) => !LEADING.includes(key) || meant.includes(key))));
  const all = [{}, ...others].map(one);
  return all.filter((a, i) => all.findIndex((b) => JSON.stringify(b) === JSON.stringify(a)) === i);
}

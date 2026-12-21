// What can lie behind the page, shared by server and browser. A line here is all a new one needs, and a label in setup.js.

/** Color, painted: CSS backgrounds made of --color and --accent. */
const PAINTS = {
  glow: "radial-gradient(45rem 32rem at 88% 4rem, var(--color), transparent 70%), radial-gradient(40rem 30rem at 0% 34rem, var(--accent), transparent 70%), radial-gradient(50rem 36rem at 100% 100%, var(--accent), transparent 70%)",
  dawn: "linear-gradient(var(--accent), var(--color) 18rem, transparent 46rem)",
  aurora: "linear-gradient(115deg, transparent 12%, var(--color) 28%, transparent 44%, var(--accent) 62%, transparent 80%)",
  spots: "radial-gradient(circle at 18% 22%, var(--color) 0 7rem, transparent 7.1rem), radial-gradient(circle at 86% 12%, var(--accent) 0 11rem, transparent 11.1rem), radial-gradient(circle at 70% 78%, var(--color) 0 9rem, transparent 9.1rem), radial-gradient(circle at 6% 88%, var(--accent) 0 5rem, transparent 5.1rem)",
};

/** A tile that repeats: lines, or with `fill` surfaces. */
const tile = (width, height, body, fill) => `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body[0] === "<" ? body : `<path d="${body}" ${fill ? "" : 'fill="none" stroke="#000" stroke-width="1.5"'}/>`}</svg>`,
)}") 0 0 / ${width}px ${height}px`;
const PALE = "rgb(0 0 0 / .35)"; // for surfaces: as quiet as lines

/** Patterns, as masks: the page's color shows through them. */
const MASKS = {
  dots: "radial-gradient(circle, #000 1.5px, transparent 2px) 0 0 / 22px 22px",
  lines: "linear-gradient(#000 1.5px, transparent 1.5px) 0 0 / 100% 30px",
  grid: "linear-gradient(#000 1.5px, transparent 1.5px) 0 0 / 44px 44px, linear-gradient(90deg, #000 1.5px, transparent 1.5px) 0 0 / 44px 44px",
  stripes: "repeating-linear-gradient(135deg, #000 0 1.5px, transparent 1.5px 16px)",
  bands: `repeating-linear-gradient(135deg, ${PALE} 0 34px, transparent 34px 68px)`,
  checks: `conic-gradient(${PALE} 25%, transparent 0 50%, ${PALE} 0 75%, transparent 0) 0 0 / 64px 64px`,
  plus: tile(38, 38, "M19 13v12M13 19h12"),
  zigzag: tile(40, 22, "M0 16 10 6 20 16 30 6 40 16"),
  waves: tile(120, 28, "M0 14q30-22 60 0t60 0"),
  scales: tile(48, 48, "M0 24a24 24 0 0 1 48 0M-24 48a24 24 0 0 1 48 0M24 48a24 24 0 0 1 48 0"),
  honey: tile(56, 100, "M28 66 0 50V16L28 0l28 16v34L28 66v34"),
  triangles: tile(52, 90, "M0 0h52M0 45h52M0 90h52M0 0l52 90M52 0 0 90"),
  diamonds: tile(40, 60, "M20 0 40 30 20 60 0 30z"),
  bricks: tile(64, 44, "M0 0h64M0 22h64M0 44h64M16 0v22M48 22v22"),
  rings: "repeating-radial-gradient(circle at 92% 8rem, transparent 0 46px, #000 47px 48px)",
  rays: `repeating-conic-gradient(at 88% 6rem, ${PALE} 0 6deg, transparent 6deg 12deg)`,
  bubbles: tile(150, 150, '<g fill="none" stroke="#000" stroke-width="1.5"><circle cx="38" cy="40" r="26"/><circle cx="104" cy="30" r="11"/><circle cx="112" cy="98" r="30"/><circle cx="34" cy="112" r="15"/><circle cx="70" cy="76" r="6"/></g>'),
  contours: tile(260, 220, "M70 18c44-22 96 6 88 48s-52 54-92 44S20 42 70 18zM76 34c30-14 68 4 62 32s-38 38-64 30-32-48 2-62zM82 50c18-8 40 2 36 18s-22 22-38 16-16-26 2-34zM196 124c30-10 54 14 48 40s-40 38-66 26-18-56 18-66zM200 140c18-6 32 8 28 24s-24 22-38 14-10-32 10-38zM40 150c20-10 52 0 50 22s-30 32-52 24-20-36 2-46z"),
  confetti: tile(120, 120, '<path d="m14 20 10 5-2 4-10-5zM70 10l3 11-4 1-3-11zM98 52l10-6 2 4-10 6zM30 74l8 8-3 3-8-8zM78 92l11 2-1 4-11-2z"/><circle cx="48" cy="44" r="3.5"/><circle cx="104" cy="104" r="3.5"/><circle cx="12" cy="106" r="3.5"/><circle cx="96" cy="22" r="2.5"/>'),
  stars: tile(110, 110, "M26 12l4 11 11 4-11 4-4 11-4-11-11-4 11-4zM82 58l5 14 14 5-14 5-5 14-5-14-14-5 14-5zM80 14l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM24 78l2 6 6 2-6 2-2 6-2-6-6-2 6-2z", true),
  hearts: tile(90, 90, "M24 34 12 22a7.5 7.5 0 0 1 12-9 7.5 7.5 0 0 1 12 9zM68 80 56 68a7.5 7.5 0 0 1 12-9 7.5 7.5 0 0 1 12 9z", true),
  leaves: tile(110, 110, "M16 44C14 22 28 10 48 12 50 32 38 46 16 44zM10 50 40 20M94 66c2 22-12 34-32 32-2-20 10-34 32-32zM100 60 70 90"),
  flowers: tile(110, 110, '<g id="f" fill="none" stroke="#000" stroke-width="1.5"><circle cx="30" cy="30" r="3.5"/><circle cx="30" cy="21" r="5.5"/><circle cx="38.6" cy="27.2" r="5.5"/><circle cx="35.3" cy="37.3" r="5.5"/><circle cx="24.7" cy="37.3" r="5.5"/><circle cx="21.4" cy="27.2" r="5.5"/></g><use href="#f" x="52" y="50"/>'),
  paper: tile(180, 180, '<filter id="n" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2.5 0 0 0 -.95"/></filter><rect width="180" height="180" filter="url(#n)"/>'),
};

export const BACKS = [...Object.keys(PAINTS), ...Object.keys(MASKS)];

/** Whether it is a pattern: only these have a size. @param {string} key */
export const isPattern = (key) => Object.hasOwn(MASKS, key);

/** What is chosen as CSS variables. @param {string[]} chosen @returns {[string, string][]} */
export const backVars = (chosen) => [["--back-paint", PAINTS, "none"], ["--back-mask", MASKS, "linear-gradient(#0000, #0000)"]]
  .map(([name, all, none]) => [name, chosen.filter((key) => Object.hasOwn(all, key)).map((key) => all[key]).join(", ") || none]);

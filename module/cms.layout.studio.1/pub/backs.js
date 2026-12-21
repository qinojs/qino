// What can lie behind the page, shared by server and browser. A line here is all a new one needs, and a label in setup.js.

/** Color, painted: CSS backgrounds made of --color and --accent. */
const PAINTS = {
  glow: "radial-gradient(45rem 32rem at 88% 4rem, var(--color), transparent 70%), radial-gradient(40rem 30rem at 0% 34rem, var(--accent), transparent 70%), radial-gradient(50rem 36rem at 100% 100%, var(--accent), transparent 70%)",
  dawn: "linear-gradient(var(--accent), var(--color) 18rem, transparent 46rem)",
  aurora: "linear-gradient(115deg, transparent 12%, var(--color) 28%, transparent 44%, var(--accent) 62%, transparent 80%)",
  mist: "radial-gradient(38rem 30rem at 12% 6rem, var(--color), transparent 70%), radial-gradient(34rem 28rem at 78% 2rem, var(--accent), transparent 70%), radial-gradient(44rem 34rem at 92% 44rem, var(--color), transparent 70%), radial-gradient(40rem 32rem at 22% 62rem, var(--accent), transparent 70%)",
  veil: "linear-gradient(var(--color), transparent 40rem)",
  horizon: "linear-gradient(0deg, var(--color), transparent 40rem)",
  spotlight: "radial-gradient(56rem 34rem at 50% 0, var(--color), transparent 72%)",
  corner: "radial-gradient(circle 62rem at 100% 0, var(--color), var(--accent) 38%, transparent 72%)",
  diagonal: "linear-gradient(135deg, var(--color), transparent 42% 58%, var(--accent))",
  duo: "linear-gradient(90deg, var(--color), var(--accent))",
  edges: "linear-gradient(90deg, var(--color), transparent 24% 76%, var(--accent))",
  arc: "radial-gradient(85rem 46rem at 50% -8rem, transparent 52%, var(--accent) 66%, var(--color) 78%, transparent)",
  silk: "repeating-linear-gradient(118deg, var(--color), transparent 13rem 17rem, var(--accent) 30rem, transparent 43rem 47rem, var(--color) 60rem)",
  fan: "conic-gradient(from 180deg at 82% 0, transparent, var(--color) 12%, transparent 24%, var(--accent) 38%, transparent 50%)",
};

/** A tile that repeats: lines, or any SVG. */
const tile = (width, height, body) => `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${body[0] === "<" ? body : `<path d="${body}" fill="none" stroke="#000" stroke-width="2.5"/>`}</svg>`,
)}") 0 0 / ${width}px ${height}px`;
const PALE = "rgb(0 0 0 / .35)"; // for surfaces: as quiet as lines

/** Patterns, as masks: the page's color shows through them. main.css draws them at .6, so thinner lines would get lost. */
const MASKS = {
  dots: "radial-gradient(circle, #000 2px, transparent 2.7px) 0 0 / 24px 22px",
  lines: "linear-gradient(#000 2.5px, transparent 2.5px) 0 0 / 100% 30px",
  grid: "linear-gradient(#000 2.5px, transparent 2.5px) 0 0 / 44px 44px, linear-gradient(90deg, #000 2.5px, transparent 2.5px) 0 0 / 44px 44px",
  stripes: "repeating-linear-gradient(135deg, #000 0 2.5px, transparent 2.5px 18px)",
  bands: `repeating-linear-gradient(135deg, ${PALE} 0 34px, transparent 34px 68px)`,
  checks: `conic-gradient(${PALE} 25%, transparent 0 50%, ${PALE} 0 75%, transparent 0) 0 0 / 64px 64px`,
  plus: tile(38, 38, "M19 13v12M13 19h12"),
  waves: tile(120, 28, "M0 14q30-22 60 0t60 0"),
  honey: tile(56, 100, "M28 66 0 50V16L28 0l28 16v34L28 66v34"),
  triangles: tile(52, 90, "M0 0h52M0 45h52M0 90h52M0 0l52 90M52 0 0 90"),
  diamonds: tile(40, 60, "M20 0 40 30 20 60 0 30z"),
  rings: "repeating-radial-gradient(circle at 92% 8rem, transparent 0 45px, #000 46px 48px)",
  rays: `repeating-conic-gradient(at 88% 6rem, ${PALE} 0 4deg, transparent 4deg 8deg)`,
  paper: tile(180, 180, '<filter id="n" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2.5 0 0 0 -.95"/></filter><rect width="180" height="180" filter="url(#n)"/>'),
};

export const BACKS = [...Object.keys(PAINTS), ...Object.keys(MASKS)];

/** Whether it is a pattern: only these have a size. @param {string} key */
export const isPattern = (key) => Object.hasOwn(MASKS, key);

/** What is chosen as CSS variables. @param {string[]} chosen @returns {[string, string][]} */
export const backVars = (chosen) => [["--back-paint", PAINTS, "none"], ["--back-mask", MASKS, "linear-gradient(#0000, #0000)"]]
  .map(([name, all, none]) => [name, chosen.filter((key) => Object.hasOwn(all, key)).map((key) => all[key]).join(", ") || none]);

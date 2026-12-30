import { createRequire } from "node:module";

const LIMIT = 16_000;
const SITE = '#container.studio[qcms-mod="layout.studio.1"]:not([qcms-name="login"], :has([qcms-mod^="cont.login"]))';
const ROOT = SITE + ' > main#content > [qcms-mod="cont.flexible"] > ';
const SECTION = 'section[qcms-mod="cont.section"]:not(:has(form, input:not(.qgCMS input), button, select, textarea, nav, dialog, iframe, [qcms-mod]:not([qcms-mod="cont.text"], [qcms-mod="cont.items"], [qcms-mod="cont.image"])))';
const IMAGE = " .u2-width cms-image"; // never the absolutely positioned section background
const TITLE = " :is(u2-textfit:has(> h1), h1:not(u2-textfit > h1))";
const TARGET = /^section(\[qcms-id="[1-9]\d*"\]|:nth-child\(([1-9]\d?)\))?( (?:\.u2-width|\.u2-grid(?: > div(?::nth-child\([1-9]\d?\))?)?|h[123]|p|ul|li|cms-image))?$/;
const COLOR = /^#[a-f0-9]{6}$/i;
const SPACE = /^(?:0|(?:4|[0-3](?:\.\d{1,2})?|\.\d{1,2})(?:rem|vw))$/;
const VALUES = new Map<string, RegExp>([
  ["color", COLOR], ["background-color", COLOR],
  ["font-family", /^(?:serif|sans-serif|system-ui|monospace|Georgia, serif|Arial, sans-serif|var\(--font-[12]\))$/],
  ["font-style", /^(?:normal|italic)$/],
  ["font-weight", /^[3-9]00$/],
  ["font-size", /^(?:5|[1-4](?:\.\d{1,2})?)rem$/],
  ["line-height", /^(?:1(?:\.\d{1,2})?|2)$/],
  ["letter-spacing", /^-?0?\.(?:0[0-6]|[1-2])em$/],
  ["text-transform", /^(?:none|uppercase)$/],
  ["text-align", /^(?:start|end|center)$/],
  ["max-width", /^(?:none|[3-9]\drem)$/],
  ["display", /^(?:block|grid)$/],
  ["grid-template-columns", /^[1-4]fr(?: [1-4]fr){0,2}$/],
  ["align-items", /^(?:start|center|end|stretch)$/],
  ["border-radius", SPACE],
]);

function light(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b + .05;
}

function allowed(key: string, value: string, target: string) {
  if (target === "body" && key !== "color" && key !== "background-color") return false;
  if (/^(?:gap|(?:margin|padding)(?:-block|-inline)?)$/.test(key))
    return value.split(" ").length <= 2 && value.split(" ").every(v => SPACE.test(v));
  if (/^border(?:-top|-bottom|-left|-right)?$/.test(key)) return /^[1-6]px (?:solid|dashed|double) #[\da-f]{6}$/i.test(value);
  if (["display", "grid-template-columns", "align-items"].includes(key) && !/ \.u2-(width|grid(?: > div)?)$/.test(target)) return false;
  if (key === "font-size" && (target.endsWith(" h1") || (!/ h[23]$/.test(target) && parseFloat(value) > 2))) return false;
  if (key === "letter-spacing" && Number.parseFloat(value) < -.06) return false;
  return VALUES.get(key)?.test(value);
}

/** Rebuild flat rules from a closed grammar. Never serialize PostCSS nodes or their raw tokens. */
export function filterCss(source: string, sections?: number[]) {
  if (!source || source.length > LIMIT) throw Error("Expected up to 16000 characters of CSS");
  // Resolve the parser already shipped with sanitize-html, even with isolated node_modules.
  const { parse } = createRequire(createRequire(import.meta.url).resolve("sanitize-html"))("postcss");
  const rules: string[] = [];
  for (const rule of parse(source).nodes) {
    if (rule.type !== "rule") continue;
    const selector = rule.selector;
    const match = TARGET.exec(selector);
    if (!match && selector !== "body") continue;
    if (rules.length >= 64) throw Error("Too many Studio rules");
    const values = new Map<string, string>();
    for (const decl of rule.nodes) {
      if (decl.type !== "decl" || decl.important || !allowed(decl.prop, decl.value, selector)) continue;
      values.set(decl.prop, decl.value);
    }
    // A foreground always travels with its background, including across cascading rules.
    const ink = values.get("color"), paper = values.get("background-color");
    if (ink || paper) {
      if (!ink || !paper || Math.max(light(ink), light(paper)) / Math.min(light(ink), light(paper)) < 4.5)
        throw Error("Use a color and background-color together with contrast of at least 4.5");
    }
    if (!values.size) continue;
    if (!match) {
      // u2-skin takes just the checked pair. Never pass selectors or rules through to the frame.
      rules.push(`${SITE} { --color-text: ${ink}; --color-bg: ${paper}; }`);
      continue;
    }
    const body = [...values].map(([key, value]) => `  ${key}: ${value};`).join("\n");
    let [, suffix = "", position, part = ""] = match;
    if (position && sections) {
      const id = sections[Number(position) - 1];
      if (!Number.isSafeInteger(id) || id < 1) continue;
      suffix = `[qcms-id="${id}"]`;
    }
    const target = part === " h1" ? TITLE : part === " cms-image" ? IMAGE : part;
    rules.push(`${ROOT}${SECTION}${suffix}${target} {\n${body}\n}`);
  }
  if (!rules.length) throw Error("No usable Studio CSS");
  const css = rules.join("\n") + "\n";
  if (editable(css).length > LIMIT) throw Error("Studio CSS too long to edit");
  return css;
}

export const editable = (css: string) => css
  .replaceAll(ROOT + SECTION, "section").replaceAll(TITLE, " h1").replaceAll(IMAGE, " cms-image")
  .replaceAll(SITE + " { --color-text:", "body { color:").replaceAll("--color-bg:", "background-color:");

// Leave other pages out of the model's budget and restore their rules unchanged.
export function pageCss(source: string, sections: number[] = []) {
  let keep = "";
  const current = source.slice(0, LIMIT).replace(/section(\[qcms-id="(\d+)"\])[^{}]*\{[^{}]*\}/g, (rule, selector, id) => {
    const index = sections.indexOf(Number(id));
    if (index >= 0) return rule.replace(selector, `:nth-child(${index + 1})`);
    keep += rule + "\n";
    return "";
  });
  return { current: current.replace(/\s+/g, " "), keep };
}

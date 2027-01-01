import { createRequire } from "node:module";

/* A design may look as it likes, but it stays within the page: no address, no script, not the login, not the CMS.
   What is taste is not decided here. */
const LIMIT = 60_000;
const HEAD = "/* Studio */\n";
/** Selectors only match below the page, wherever they start; a login is never dressed up. */
const SCOPE = '@scope (#container.studio:not([qcms-name="login"], :has([qcms-mod^="cont.login"]))) to (.qgCMS, [qcms-mod^="cont.login"]) {\n';
const END = "}\n";
/** Keeps `#container …` from being looked for inside the container: only a selector naming :scope is taken as written. */
const HERE = ":where(:scope, :scope *)";
const FRAME = /^(?:(?:html|:root)(?::has\([^,]*\))?|(?:html(?::has\([^,]*\))?\s*>?\s*)?body)$/; // beyond the page only variables and its ground
const FONTS = /^--(?:font-(?:text|heading)|studio-ui-font)$/; // chosen by name, see compose.ts
const DATA = /url\(\s*(?:"data:image\/svg\+xml[;,][^"\\]*"|'data:image\/svg\+xml[;,][^'\\]*')\s*\)/gi; // an image in CSS runs nothing and loads nothing
const LOADS = /(?:url|src|image|image-set|cross-fade|element|expression)\s*\(|\/\/|[\\{}<>@;]/i;

// deno-lint-ignore no-explicit-any
type Css = any; // a PostCSS node
/** The parser already shipped with sanitize-html, even with isolated node_modules. */
const parser = (): { parse(css: string): Css } => createRequire(createRequire(import.meta.url).resolve("sanitize-html"))("postcss");

const balanced = (text: string) => {
  let open = 0;
  for (const c of text) if (c === "(") open++; else if (c === ")" && --open < 0) return false;
  return !open;
};

function declaration({ prop, value, important }: Css) {
  if (!/^-{0,2}[a-z][\w-]*$/i.test(prop) || /^(?:behavior|src|-moz-binding)$/i.test(prop) || FONTS.test(prop)) return "";
  if (!value.trim() || /<\/(?:style|script)/i.test(value)) return "";
  let rest = value.replace(DATA, "x");
  if (prop === "content") rest = rest.replace(/"[^"]*"|'[^']*'/g, "x");
  if (LOADS.test(rest) || !balanced(rest)) return "";
  return `${prop}: ${value.trim()}${important ? " !important" : ""};`;
}

/** Before a pseudo-element, nothing else may follow one. */
const here = (selector: string) => selector.replace(/(?=::|:(?:before|after|first-line|first-letter)\b|$)/, HERE);

/** Rebuilt from what was understood: [for the frame, for the page]. */
function rebuild(nodes: Css[], within: "" | "rule" | "keyframes" = ""): [string, string] {
  let frame = "", page = "";
  for (const node of nodes) {
    if (node.type === "decl") page += declaration(node);
    if (node.type === "rule") {
      if (/[{}<@\\;]/.test(node.selector) || !balanced(node.selector)) continue;
      const selectors: string[] = within === "keyframes" ? [node.selector] : node.selectors;
      const outer = selectors.filter((s) => FRAME.test(s)), inner = selectors.filter((s) => !FRAME.test(s));
      const [, body] = rebuild(node.nodes, "rule");
      if (inner.length && body) page += `${(within ? inner : inner.map(here)).join(", ")} { ${body} }\n`;
      const ground = outer.length ? node.nodes.filter((n: Css) => n.type === "decl" && /^(?:--.*|color|color-scheme|background(?:-.*)?|font-family)$/.test(n.prop)).map(declaration).join("") : "";
      if (ground) frame += `${outer.join(", ")} { ${ground} }\n`;
    }
    if (node.type === "atrule" && node.nodes) {
      if (node.name === "layer") { // it comes last anyway, in a layer it would lose
        const [outer, inner] = rebuild(node.nodes, within);
        frame += outer; page += inner;
        continue;
      }
      const animation = node.name === "keyframes";
      if (!animation && !/^(?:media|supports|container)$/.test(node.name)) continue;
      if (!/^[\w\s().:<>=,%/+*-]+$/.test(node.params) || !balanced(node.params)) continue;
      const [outer, inner] = rebuild(node.nodes, animation ? "keyframes" : within);
      if (outer) frame += `@${node.name} ${node.params} {\n${outer}}\n`;
      if (inner) page += `@${node.name} ${node.params} {\n${inner}}\n`;
    }
  }
  return [frame, page];
}

/** Never serialize PostCSS nodes or their raw tokens. */
export function filterCss(source: string) {
  if (!source || source.length > LIMIT) throw Error(`Expected up to ${LIMIT} characters of CSS`);
  const [frame, page] = rebuild(parser().parse(editable(source)).nodes);
  if (!frame && !page) throw Error("No usable Studio CSS");
  return HEAD + frame + SCOPE + page + END;
}

/** As it is written by hand: without the frame the filter puts around it. */
export const editable = (css: string) => css.startsWith(HEAD) && css.includes(SCOPE) && css.endsWith(END)
  ? css.slice(HEAD.length, -END.length).replace(SCOPE, "").replaceAll(HERE, "") : css;

/** What only concerns sections of other pages: a new design does not see it and leaves it as it is. */
export function pageCss(source: string, sections: number[] = []) {
  let current = "", keep = "";
  const own = new Set(sections.map(String));
  for (const node of source ? parser().parse(source).nodes : []) {
    const text = node.toString(), ids = [...text.matchAll(/\[qcms-id=["']?(\d+)/g)].map((m) => m[1]);
    if (ids.length && !ids.some((id) => own.has(id))) keep += text + "\n";
    else current += text + "\n";
  }
  return { current, keep };
}

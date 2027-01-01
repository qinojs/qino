import { createRequire } from "node:module";

/* A design may look as it likes, but it stays within the page: no address, no script, not the login, not the CMS.
   What is taste is not decided here. */
const LIMIT = 60_000;
const HEAD = "/* Studio */\n";
/** Selectors only match below the page, wherever they start; a login is never dressed up. */
const SCOPE = '@scope (#container.studio:not([qcms-name="login"], :has([qcms-mod^="cont.login"]))) to (.qgCMS, [qcms-mod^="cont.login"]) {\n';
const END = "}\n";
/** A design may start at the container as main.css does. In the scope that is `:scope`, for `#container …` would be looked for inside. */
const CONTAINER = /^(?:.*[\s>])?#container(?:\.studio)?(?![\w-])/;
const FRAME = /^(?:(?:html|:root)(?::has\([^,]*\))?|(?:html(?::has\([^,]*\))?\s*>?\s*)?body)$/; // beyond the page only variables and its ground
const SET = /^--(?:font-(?:text|heading|title)|studio-ui-font|set-[\w-]+)$/; // set in the form, see design.js
const SET_FRAME = /^--(?:color|accent|color-bg|width|gap|radius|control-radius|line-width)$/; // and so are these for the whole page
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
  if (!/^-{0,2}[a-z][\w-]*$/i.test(prop) || /^(?:behavior|src|-moz-binding)$/i.test(prop) || SET.test(prop)) return "";
  if (!value.trim() || /<\/(?:style|script)/i.test(value)) return "";
  let rest = value.replace(DATA, "x");
  if (prop === "content") {
    if (/\p{L}{2}/u.test(rest.replace(/\b(?:none|normal|counters?|attr|open-quote|close-quote)\b.*/, ""))) return ""; // words belong to the texts: nobody could edit or translate them here
    rest = rest.replace(/"[^"]*"|'[^']*'/g, "x");
  }
  if (LOADS.test(rest) || !balanced(rest)) return "";
  return `${prop}: ${value.trim()}${important ? " !important" : ""};`;
}

/** Rebuilt from what was understood: [for the frame, for the page]. */
/** What occurs everywhere. How a single one stands out is decided where it is used, not by the style of the site. */
export const ELEMENTS = /\.(?:u2-card|btn)(?![\w-])|(?<![\w.#-])(?:table|thead|tbody|tfoot|tr|td|th|button|input|select|textarea|fieldset|legend|label|u2-input)(?![\w-])/;

function rebuild(nodes: Css[], within: "" | "rule" | "keyframes" = "", without?: RegExp): [string, string] {
  let frame = "", page = "";
  for (const node of nodes) {
    if (node.type === "decl") page += declaration(node);
    if (node.type === "rule") {
      if (/[{}<@\\;]/.test(node.selector) || !balanced(node.selector) || /\[qcms-id/.test(node.selector)) continue; // a look is for every section, not for one
      const selectors: string[] = within === "keyframes" ? [node.selector] : node.selectors.filter((s: string) => !without?.test(s));
      const outer = selectors.filter((s) => FRAME.test(s)), inner = selectors.filter((s) => !FRAME.test(s));
      const [, body] = rebuild(node.nodes, "rule", without);
      if (inner.length && body) page += `${(within ? inner : inner.map((selector) => selector.replace(CONTAINER, ":scope"))).join(", ")} { ${body} }\n`;
      const ground = outer.length ? node.nodes.filter((n: Css) => n.type === "decl" && !SET_FRAME.test(n.prop) && /^(?:--.*|color|background(?:-.*)?|font-family)$/.test(n.prop)).map(declaration).join("") : "";
      if (ground) frame += `${outer.join(", ")} { ${ground} }\n`;
    }
    if (node.type === "atrule" && node.nodes) {
      if (node.name === "layer") { // it comes last anyway, in a layer it would lose
        const [outer, inner] = rebuild(node.nodes, within, without);
        frame += outer; page += inner;
        continue;
      }
      const animation = node.name === "keyframes";
      if (!animation && !/^(?:media|supports|container)$/.test(node.name)) continue;
      if (!/^[\w\s().:<>=,%/+*-]+$/.test(node.params) || !balanced(node.params)) continue;
      const [outer, inner] = rebuild(node.nodes, animation ? "keyframes" : within, without);
      if (outer) frame += `@${node.name} ${node.params} {\n${outer}}\n`;
      if (inner) page += `@${node.name} ${node.params} {\n${inner}}\n`;
    }
  }
  return [frame, page];
}

/** Never serialize PostCSS nodes or their raw tokens. */
/** `without`: selectors to leave out. */
export function filterCss(source: string, without?: RegExp) {
  if (!source || source.length > LIMIT) throw Error(`Expected up to ${LIMIT} characters of CSS`);
  const [frame, page] = rebuild(parser().parse(editable(source)).nodes, "", without);
  if (!frame && !page) throw Error("No usable Studio CSS");
  return HEAD + frame + SCOPE + page + END;
}

/** As it is written by hand: without the frame the filter puts around it. */
export const editable = (css: string) => css.startsWith(HEAD) && css.includes(SCOPE) && css.endsWith(END)
  ? css.slice(HEAD.length, -END.length).replace(SCOPE, "") : css;

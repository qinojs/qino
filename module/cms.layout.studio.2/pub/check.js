// What a design does to the page, measured as a visitor gets it: in a frame without the CMS, on a desk and on a phone.

const WIDTHS = [1280, 390];

/** The page of a visitor, without this session and all that is only there while editing. Undefined if there is none. */
export async function publicPage() {
  const response = await fetch(location.href, { credentials: "omit" }).catch(() => {});
  if (!response?.ok) return;
  const html = await response.text(), page = new DOMParser().parseFromString(html, "text/html").querySelector("#container.studio");
  if (page) return { html, page };
}

/** Problems as sentences for the model. `dress(document)` brings what is not stored yet: variables and fonts. The page is measured with the sample below it. */
export async function check(html, css, dress, sample) {
  const found = await Promise.all(WIDTHS.map(async (width) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-same-origin"; // no scripts, so images come from their noscript
    frame.style.cssText = `position: fixed; inset: 0 auto auto -9999px; inline-size: ${width}px; block-size: 800px; visibility: hidden`;
    frame.srcdoc = html;
    try {
      await new Promise((done) => { frame.onload = done; document.body.append(frame); setTimeout(done, 15_000); });
      const doc = frame.contentDocument;
      for (const link of doc.querySelectorAll('link[href*="/d."][href*="cms.layout.studio.2/pub/main.css"]')) link.disabled = true;
      const still = doc.createElement("style"), style = doc.createElement("style");
      still.textContent = "*, ::before, ::after { animation: none !important; transition: none !important }";
      style.textContent = css;
      doc.head.append(still, style);
      doc.querySelector("#content").insertAdjacentHTML("beforeend", `<div>${sample}</div>`);
      await dress(doc);
      const now = [...width === WIDTHS[0] ? lost(doc, style.sheet) : [], ...measure(doc)];
      for (const el of doc.querySelectorAll("#content :is(h1, h2, h3, p)")) if (!el.children.length) el.textContent += " " + el.textContent;
      const long = measure(doc).filter((text) => !/contrast/.test(text)).filter((text) => !now.includes(text)).map((text) => `with texts twice as long: ${text}`);
      return [...now, ...long];
    } finally { frame.remove(); }
  }));
  const all = Map.groupBy(found.flatMap((list, i) => list.map((text) => [text, `${WIDTHS[i]}px`])), ([text]) => text);
  return [...all].map(([text, at]) => `${at.map(([, width]) => width).join(" and ")} wide: ${text}`).slice(0, 30);
}

const quote = (text) => `"${text.trim().replace(/\s+/g, " ").slice(0, 40)}"`;
/** Where something is, in the words of a selector. */
const where = (el) => {
  const part = el.closest("[qcms-id]"), tag = el.localName + [...el.classList].map((name) => "." + name).join("");
  return part && part !== el ? `[qcms-id="${part.getAttribute("qcms-id")}"] ${tag}` : tag;
};

/** Rules that match nothing: a browser does not say so. A few are normal, made for what may come. */
function lost(doc, sheet) {
  let all = 0;
  const out = [], container = doc.querySelector("#container");
  const walk = (rules, parent) => {
    for (const rule of rules) {
      let here = parent;
      if (rule.selectorText) {
        const own = rule.selectorText;
        const plain = own.replace(/::[\w-]+(?:\([^)]*\))?|:(?:before|after|hover|active|focus(?:-\w+)?|visited|target|open|checked|disabled|popover-open)\b/g, "").replace(/:(?:is|where|not)\(\s*\)/g, "").trim() || "*";
        here = !parent ? plain : plain.includes("&") ? plain.replaceAll("&", `:is(${parent})`) : `:is(${parent}) ${plain}`;
        all++;
        try { if (!doc.querySelector(here.replaceAll(":scope", "#container"))) out.push(`no element matches ${here}`); } catch { /* not to be told without the states */ }
      }
      if (rule.cssRules && !/Keyframes/.test(rule.constructor.name)) walk(rule.cssRules, here);
    }
  };
  if (container) walk(sheet.cssRules, "");
  return out.length * 3 > all ? out.slice(0, 10) : [];
}

function measure(doc) {
  const out = new Set(), view = doc.defaultView, width = doc.documentElement.clientWidth, texts = [];
  const container = doc.querySelector("#container");
  const wide = doc.documentElement.scrollWidth > width + 1;
  const walker = doc.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, el = node.parentElement;
    if (!node.data.trim() || el.closest("noscript, script, style, svg") || !el.checkVisibility({ opacityProperty: true })) continue;
    const style = view.getComputedStyle(el), range = doc.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect(), boxes = [...range.getClientRects()]; // the lines, for a text that wraps
    if (box.width < 2 || box.height < 2) continue; // for screen readers only
    const name = `${where(el)} ${quote(node.data)}`;

    if ((style.hyphens !== "auto" || parseFloat(style.fontSize) > 22) && !/[\u00ad]/.test(node.data)) for (const { 0: word, index } of node.data.matchAll(/[\p{L}\p{N}.,:]{2,}/gu)) {
      range.setStart(node, index); range.setEnd(node, index + word.length);
      if (new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4))).size > 1 && range.getBoundingClientRect().height > parseFloat(style.fontSize) * 1.7) { out.add(`the word ${quote(word)} breaks apart in ${where(el)}`); break; }
    }
    if (box.right > width + 1 || box.left < -1) out.add(`${name} runs beyond the edge`);
    for (let up = el; up && up !== doc.body; up = up.parentElement) {
      const { overflowX, overflowY } = view.getComputedStyle(up), clip = up.getBoundingClientRect();
      if (overflowX !== "visible" && (box.right > clip.right + 2 || box.left < clip.left - 2) && !/auto|scroll/.test(overflowX)
        || overflowY !== "visible" && (box.bottom > clip.bottom + 4 || box.top < clip.top - 4) && !/auto|scroll/.test(overflowY)) { out.add(`${name} is cut off by ${where(up)}`); break; }
    }
    const ground = groundOf(el, view), size = parseFloat(style.fontSize);
    if (ground && style.webkitTextFillColor === style.color) {
      const ratio = contrast(rgba(style.color), ground), needs = size >= 24 || size >= 18.6 && style.fontWeight >= 700 ? 3 : 4.5;
      if (ratio < needs) out.add(`${name} has a contrast of ${ratio.toFixed(1)}, ${needs} is needed`);
    }
    texts.push({ el, boxes, name, size });
  }
  if (wide) for (const el of container.querySelectorAll("*")) {
    if (el.getBoundingClientRect().right > width + 1 && el.checkVisibility()) { out.add(`the page scrolls sideways because of ${where(el)}`); break; }
  }
  for (const [i, a] of texts.entries()) for (const b of texts.slice(i + 1)) { // line boxes overlap a little without harm
    const meet = (p, q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 4 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > Math.min(a.size, b.size) * .6;
    if (a.boxes.some((p) => b.boxes.some((q) => meet(p, q))) && a.el !== b.el && !a.el.contains(b.el) && !b.el.contains(a.el)) out.add(`${a.name} and ${b.name} lie on top of each other`);
  }
  return [...out];
}

const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
/** Any color the browser computes, as [r, g, b, alpha]. */
function rgba(color) {
  pen.clearRect(0, 0, 1, 1);
  pen.fillStyle = color;
  pen.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
  return [r, g, b, a / 255];
}
/** The plain color behind a text. Undefined where a picture or anything placed freely may lie: that can't be told. */
function groundOf(el, view) {
  for (let up = el; up; up = up.parentElement) {
    const style = view.getComputedStyle(up), color = rgba(style.backgroundColor);
    if (style.backgroundImage !== "none" || style.opacity !== "1" || style.mixBlendMode !== "normal") return;
    if (["::before", "::after"].some((part) => { const p = view.getComputedStyle(up, part); return p.content !== "none" && p.content !== "normal" && /absolute|fixed/.test(p.position); })) return;
    if (color[3] > .98) return color;
    if (color[3] > 0 || /absolute|fixed/.test(style.position)) return;
    if (up.parentElement && [...up.parentElement.children].some((other) => other !== up && view.getComputedStyle(up.parentElement).display.includes("grid") && overlap(other, up))) return;
  }
  return [255, 255, 255, 1];
}
const overlap = (one, two) => {
  const a = one.getBoundingClientRect(), b = two.getBoundingClientRect();
  return a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
};
function contrast(a, b) {
  const light = (c) => { const [r, g, l] = c.map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * l; };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + .05) / (lo + .05);
}

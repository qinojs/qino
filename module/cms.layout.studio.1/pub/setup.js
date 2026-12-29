// The setup bar: choices beside the real page, which shows each one at once. Nothing is stored before "Apply".
import { api } from "@qino/pub/api.js";
import { html } from "@qino/pub/html.js";
import { t as tAll } from "@qino/pub/t.js";

import { alike, dominant, hex, isDark, palettes, toOklch } from "./colors.js";
import { backVars, isPattern } from "./backs.js";
import { add, basics, chance, DECORATION, CHOICES, COLORS, family, fontVars, HUES, MANY, PAIRS, samples, words } from "./design.js";

const t = tAll.in("cms.layout.studio.1");

const TITLES = {
  nav: t`Position`, scheme: t`Light or dark`, contrast: t`Contrast`, width: t`Content width`, head: t`Header`, foot: t`Footer`, brand: t`Logo and name`,
  mark: t`Current page`, read: t`Size of text`, align: t`Alignment`, button: t`Buttons`, field: t`Fields`, control: t`Size`,
  pair: t`Pairs`, size: t`Size of headings`, weight: t`Weight of headings`, shape: t`Corners`, space: t`Spacing`,
  card: t`Cards`, strength: t`Strength`, scale: t`Size`, back: t`Any number together`, hero: t`Ground`, accent: t`Accent of headings`, band: t`Sections`, picture: t`Pictures`,
};
const LABELS = {
  nav: { top: t`Top`, center: t`Centered`, side: t`Side`, float: t`Floating`, menu: t`Menu button` },
  scheme: { light: t`Light`, dark: t`Dark`, auto: t`By device` },
  contrast: { soft: t`Delicate`, normal: t`Medium`, strong: t`Strong` },
  width: { narrow: t`Narrow`, normal: t`Medium`, wide: t`Wide`, full: t`Full` },
  mark: { line: t`Line`, fill: t`Filled`, bold: t`Bold` },
  head: { line: t`Line`, tint: t`Tinted`, fill: t`Color`, shadow: t`Shadow`, blur: t`Frosted glass` },
  foot: { line: t`Line`, tint: t`Tinted`, fill: t`Color`, shadow: t`Shadow`, blur: t`Frosted glass` },
  brand: { both: t`Both`, logo: t`Only logo` },
  pair: { brand: t`Standard`, clear: t`Clear`, soft: t`Soft`, elegant: t`Elegant`, classic: t`Classic`, technical: t`Technical`,
    playful: t`Playful`, handmade: t`Handmade`, graceful: t`Graceful`, rustic: t`Rustic`, poster: t`Poster` },
  strength: { soft: t`Delicate`, normal: t`Medium`, strong: t`Strong` },
  scale: { small: t`Small`, normal: t`Medium`, large: t`Large` },
  size: { quiet: t`Small`, normal: t`Medium`, loud: t`Large` },
  weight: { light: t`Light weight`, normal: t`Medium`, bold: t`Bold` },
  read: { small: t`Small`, normal: t`Medium`, large: t`Large` },
  align: { start: t`Left`, center: t`Centered` },
  button: { fill: t`Filled`, line: t`Outlined` },
  field: { line: t`Line`, tint: t`Tinted`, bold: t`Strong` },
  control: { small: t`Small`, normal: t`Medium`, large: t`Large` },
  shape: { square: t`Square`, soft: t`Soft`, round: t`Round` },
  space: { compact: t`Compact`, normal: t`Medium`, airy: t`Airy` },
  card: { line: t`Line`, tint: t`Tinted`, lift: t`Raised` },
  back: {
    glow: t`Glow`, dawn: t`Dawn`, aurora: t`Northern lights`, mist: t`Mist`, veil: t`Veil`, horizon: t`Horizon`, spotlight: t`Spotlight`,
    corner: t`Corner`, diagonal: t`Diagonal`, duo: t`Two colors`, edges: t`Edges`, arc: t`Arc`, silk: t`Silk`, fan: t`Fan`,
    dots: t`Dots`, lines: t`Lines`, grid: t`Grid`, stripes: t`Stripes`, bands: t`Bands`, checks: t`Checks`, plus: t`Plus`, waves: t`Waves`,
    honey: t`Honeycomb`, triangles: t`Triangles`, diamonds: t`Diamonds`, rings: t`Rings`, rays: t`Rays`, paper: t`Paper`,
  },
  hero: { fade: t`Gradient`, tint: t`Tinted`, fill: t`Color` },
  accent: { color: t`Color`, fade: t`Gradient`, marker: t`Marker`, line: t`Line` },
  band: { line: t`Line`, tint: t`Tinted`, slant: t`Slanted` },
  picture: { shadow: t`Shadow`, frame: t`Offset`, tilt: t`Photo`, mono: t`Grey` },
};
/** The two colors of a palette, as dots. */
const swatches = (palette) => [palette.primaryColor, palette.accentColor].map((color) => {
  const dot = Object.assign(document.createElement("i"), { className: "-dot" });
  dot.style.background = color;
  return dot;
});
/** Yes or no. */
const CHECKS = { stick: t`Stays visible when scrolling`, caps: t`Headings in capitals`, tall: t`Opening fills the screen`, motion: t`Sections appear softly`, up: t`Button to the top` };
const PALETTES = { clear: t`Clear`, tinted: t`Tinted`, warm: t`Warm`, strong: t`Strong`, swapped: t`Swapped` };
const COLOR_NAMES = { primaryColor: t`Main color`, accentColor: t`Accent`, backgroundColor: t`Background` };
const KINDS = { "*": t`Recommended`, "": t`All`, s: t`Sans serif`, r: t`Serif`, d: t`Display`, h: t`Handwriting`, m: t`Monospace` };
/** What a row of the bar offers at once, the rest is beside it. */
const FIRST = {
  color: ["forest", "blue", "violet", "terracotta", "honey", "black"], nav: ["top", "center", "side"],
  pair: ["clear", "soft", "elegant", "classic"], shape: ["square", "soft", "round"], field: ["line", "tint", "bold"],
  hero: ["fade", "tint", "fill"], width: ["narrow", "normal", "wide", "full"],
  back: ["glow", "mist", "silk", "corner", "dots", "grid"],
};

/** The texts of the page that can be written. */
const TEXTS = "#content [cmstxt][contenteditable]";

let bar; // one at a time

/** `fresh`: the first visit, its page holds samples only. */
export async function open(id, { fresh = false } = {}) {
  if (bar) return;
  const page = document.querySelector("#container.studio"), ui = cms.panelRoot;
  if (!page) return ui.alert(t`Open a page that uses this layout first.`);
  bar = Object.assign(document.createElement("form"), { id: "studio-setup", className: "u2-card", popover: "manual" });
  try {
    const node = api.cms.node(id);
    const stored = await node.api.post({ do: "get" });
    if (!stored) return bar = undefined;
    await show(node, stored, page, ui, fresh);
    return bar;
  } catch (e) {
    bar.remove();
    bar = undefined;
    throw e;
  }
}

let styled; // once: the root keeps the sheet

/** In the CMS's shadow root: it has the look of the CMS, and the design changed here does not reach it. */
async function show(node, stored, page, ui, fresh) {
  const root = document.documentElement, box = bar;
  styled ??= ui.host.addStyle("cms.layout.studio.1/pub/setup.css");
  const fonts = await fetch(new URL("fonts.json", import.meta.url)).then((r) => r.json());

  /** The choices of an aspect: one, or any number where they go together. */
  const omit = key => stored.modern && DECORATION.includes(key);
  const radios = (key, draw) => omit(key) ? "" : html.async`<fieldset class="-choice -${key}${key in MANY ? " -many" : ""}"><legend>${TITLES[key]}</legend><div>${
    Object.keys(LABELS[key]).map((value) => html.async`<label title="${LABELS[key][value]}"><input type=${key in MANY ? "checkbox" : "radio"} name="${key}" value="${value}">${draw?.(value)}<span>${LABELS[key][value]}</span></label>`)
  }</div></fieldset>`;
  const check = (key) => omit(key) ? "" : html.async`<label class="-check -${key}"><input type=checkbox name="${key}"><span>${CHECKS[key]}</span></label>`;
  const drawn = {
    nav: (value) => html`<i class="-mini -${value}" aria-hidden=true><b></b><em></em></i>`,
    hero: (value) => html`<i class="-mini -${value}" aria-hidden=true><b></b><em></em></i>`,
    width: (value) => html`<i class="-mini -${value}" aria-hidden=true><em></em></i>`,
    field: (value) => html`<i class="-input -${value}" aria-hidden=true>Abc</i>`,
    pair: (value) => html`<i class=-sample data-pair="${value}" aria-hidden=true>Aa</i>`,
    shape: (value) => html`<i class="-corner -${value}" aria-hidden=true></i>`,
    back: (value) => html`<i class=-ground style="${backVars([value]).map(([name, css]) => `${name}:${css}`).join(";")}" aria-hidden=true></i>`,
  };
  const dots = (hues) => html`<div class=-seeds>${hues.map((hue) => html`<button type=button class="-dot u2-unstyle" data-seed="${HUES[hue]}" style="background:${HUES[hue]}" aria-label="${HUES[hue]}"></button>`)}</div>`;
  const first = (key) => html.async`<div class=-first>${FIRST[key].map((value) =>
    html.async`<button type=button class="-tile u2-unstyle" data-pick="${key}" value="${value}" title="${LABELS[key][value]}" aria-label="${LABELS[key][value]}">${drawn[key](value)}</button>`)}</div>`;
  /** A row: a few choices at once, all of them beside it. */
  const row = (key, title, some, all) => omit(key) ? "" : html.async`<section class=-row data-row="${key}">
    <h3><button type=button class="-more u2-unstyle" aria-expanded=false aria-controls="studio-${key}">${title}<span class=-now></span></button></h3>
    ${some}
    <div popover=manual id="studio-${key}" class="-all u2-card" role=group aria-label="${title}">
      <header class=-head><h2>${title}</h2><button type=button class=-done>${t`Done`}</button></header>
      <div class=-body>${all}</div>
    </div>
  </section>`;
  box.innerHTML = await html.async`
    <header class=-head><h2>${t`Set up website`}</h2><button type=button class="-undo u2-unstyle" hidden>${t`Undo`}</button></header>
    <div class=-body>
      <section class=-start>
        <h3>${t`Get a design suggested`}</h3>
        ${stored.ai ? html.async`<div class=-wish>
          <textarea name=wish rows=2 maxlength=1000 aria-label="${t`Describe your website`}" placeholder="${t`Describe your website: a small farm, calm and natural. Or give the address of your old one. Or a change: darker, menu on the left.`}"></textarea>
          <button type=button class=-suggest title="${t`Suggest a design`}" aria-label="${t`Suggest a design`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
        </div>
        ${page.querySelector(TEXTS) ? html.async`<label class="-check -texts"><input type=checkbox name=texts ${fresh ? "checked" : ""}><span>${t`Write the texts of this page too`}</span></label>` : ""}` : ""}
        <div class=-ways>
          <div class=-logo>
            <label class="-drop -tile"><input type=file name=logo accept="image/*"><img alt="" hidden><svg viewBox="0 0 24 24" aria-hidden=true><path d="M12 16V5M7 10l5-5 5 5M5 19h14" /></svg><span>${t`Choose logo`}</span></label>
            <button type=button class="-remove u2-unstyle" title="${t`Remove logo`}" aria-label="${t`Remove logo`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="m7 7 10 10M17 7 7 17" /></svg></button>
          </div>
          <button type=button class="-chance -tile u2-unstyle"><svg viewBox="0 0 24 24" aria-hidden=true><path d="M11 4l1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8zM19 15v5M16.5 17.5h5" /></svg><span>${t`Surprise me`}</span></button>
        </div>
        <div class=-looks></div>
        <p class="-note -said" role=status></p>
      </section>
      <h3 class=-part>${t`Choose yourself`}</h3>
      ${row("colors", t`Colors`, dots(FIRST.color), html.async`
        ${dots(Object.keys(HUES))}
        <fieldset class=-palettes><legend>${t`Suggestions`}</legend><div></div></fieldset>
        ${radios("scheme")}${radios("contrast")}
        <div class=-colors>${Object.keys(COLORS).map((key) => html.async`<label><input type=color name="${key}"><span>${COLOR_NAMES[key]}</span></label>`)}</div>`)}
      ${row("font", t`Font`, first("pair"), html.async`
        ${radios("pair", drawn.pair)}
        <div class=-own>
          <button type=button class="-tile u2-unstyle" popovertarget=studio-fonts data-for=heading><span>${t`Headings`}</span><b></b></button>
          <button type=button class="-tile u2-unstyle" popovertarget=studio-fonts data-for=text><span>${t`Text`}</span><b></b></button>
        </div>
        ${radios("size")}${radios("weight")}${radios("accent")}${check("caps")}${radios("read")}`)}
      ${row("back", t`Background`, first("back"), html.async`${radios("back", drawn.back)}${radios("strength")}${radios("scale")}`)}
      ${row("nav", t`Header and footer`, first("nav"), html.async`
        ${radios("nav", drawn.nav)}
        ${check("stick")}
        ${radios("brand")}${radios("mark")}${radios("head")}${radios("foot")}${check("up")}`)}
      ${row("hero", t`Opening`, first("hero"), html.async`${radios("hero", drawn.hero)}${check("tall")}`)}
      ${row("width", t`Content`, first("width"), html.async`
        ${radios("width", drawn.width)}${["align", "space", "band"].map((key) => radios(key))}${check("motion")}`)}
      ${row("shape", t`Shapes`, first("shape"), html.async`
        ${radios("shape", drawn.shape)}${["card", "picture"].map((key) => radios(key))}`)}
      ${row("field", t`Buttons and fields`, first("field"), html.async`
        ${radios("field", drawn.field)}${radios("button")}${radios("control")}`)}
      ${stored.sheet ? html.async`<details><summary>CSS</summary>
        <textarea name=css aria-label=CSS rows=12 spellcheck=false>${stored.sheet.current}</textarea>
        <button type=button class=-preview>${t`Preview`}</button>
        ${stored.sheet.previous !== undefined ? html.async`<button type=button class=-previous>${t`Previous CSS`}</button>` : ""}
      </details>` : ""}
      ${stored.files.length ? html.async`<details><summary>${t`For developers`}</summary>${stored.files.map((f) => html`<a target=_blank rel=noopener data-key="${f.key}" href="${f.url}">${f.key}</a>`)}</details>` : ""}
    </div>
    <footer class=-foot><button type=submit>${t`Apply`}</button><button type=button class="-cancel -tile u2-unstyle">${t`Cancel`}</button></footer>
    <div popover id=studio-fonts class=u2-card>
      <header class=-head><h2></h2><button type=button popovertarget=studio-fonts popovertargetaction=hide>${t`Done`}</button></header>
      <div class=-find>
        <input type=search name=find aria-label="${t`Search`}" placeholder="${t`Search`}">
        <select name=kind aria-label="${t`Kind`}">${Object.keys(KINDS).map((kind) => html.async`<option value="${kind}">${KINDS[kind]}`)}</select>
      </div>
      <div class="-list -body"></div>
    </div>`;
  const $ = (sel) => box.querySelector(sel);

  // ── What is chosen, and what the page looked like before
  const inForce = (name) => { // a color as it was chosen, as #rrggbb: <html> has it, <body> its day or night side
    const probe = Object.assign(document.createElement("i"), { hidden: true });
    root.append(probe);
    probe.style.color = `var(${name})`;
    const c = canvas(1, 1);
    c.fillStyle = getComputedStyle(probe).color;
    c.fillRect(0, 0, 1, 1);
    probe.remove();
    return hex(...c.getImageData(0, 0, 1, 1).data.slice(0, 3));
  };
  const now = {
    design: { ...stored.design },
    brand: Object.fromEntries(Object.entries(COLORS).map(([key, name]) => [key, inForce(name)])),
    logo: undefined, // untouched; else a data url, or null for none
    texts: {}, // new words by text id
  };
  const sheet = $("[name=css]"), preview = document.createElement("style");
  const original = stored.sheet && [...document.querySelectorAll("link[rel=stylesheet]")].find(link =>
    new URL(link.href).pathname === new URL(stored.cssUrl, location.href).pathname);
  const showCss = (css, source = stored.sheet?.current) => {
    if (!sheet) return;
    sheet.value = source;
    now.css = css;
    if (original) original.disabled = css !== undefined;
    preview.remove();
    if (css) {
      preview.textContent = css;
      document.head.append(preview);
    }
  };
  const touched = new Set(); // a color nobody chose stays the layout's
  const untouched = () => !touched.size && !Object.values(stored.brand).some(Boolean);
  const before = { design: { ...stored.design }, images: [...page.querySelectorAll(".-brand")].map((el) => el.querySelector("img")?.cloneNode()) };

  /** A soft passage from one look to the next, where the browser has it and motion is welcome. */
  const change = (fn) => {
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return fn();
    document.startViewTransition(fn).ready.catch(() => {}); // skipped by the next one
  };
  const paint = () => {
    for (const key of Object.keys({ ...CHOICES, ...MANY })) page.dataset[key] = now.design[key];
    for (const key of touched) root.style.setProperty(COLORS[key], now.brand[key]);
    for (const [name, value] of fontVars(now.design, fonts)) root.style.setProperty(name, value);
    for (const [name, value] of backVars(words(now.design.back))) page.style.setProperty(name, value);
  };
  const pair = () => Object.keys(PAIRS).find((key) => PAIRS[key][0] === now.design.heading && PAIRS[key][1] === now.design.text);
  const has = (key, value) => key in MANY ? words(now.design[key]).includes(value) : value === (key === "pair" ? pair() : now.design[key]);
  let turn = 0;
  const sync = () => {
    for (const key in LABELS) for (const input of box.querySelectorAll(`[name="${key}"]`))
      input.checked = has(key, input.value);
    for (const [key, value] of Object.entries(now.brand)) $(`[name="${key}"]`).value = value;
    for (const key in CHECKS) if (!omit(key)) $(`[name=${key}]`).checked = now.design[key] === "yes";
    $(".-check.-stick").hidden = ["side", "float"].includes(now.design.nav) || has("head", "blur"); // they always stay
    $("fieldset.-strength").disabled = !now.design.back; // without effect
    $("fieldset.-scale").disabled = !words(now.design.back).some(isPattern);
    $("[name=foot][value=blur]").parentNode.hidden = !now.design.back; // nothing would show through
    for (const button of box.querySelectorAll("[data-for]")) {
      const font = now.design[button.dataset.for], name = button.querySelector("b");
      name.style.fontFamily = font && `"${family(font, fonts[font])}"`;
      if (font) name.textContent = font;
      else LABELS.pair.brand.then((text) => { name.textContent = text; });
    }
    for (const button of box.querySelectorAll("[data-palette]")) button.ariaPressed = button.dataset.palette === taken();
    for (const button of box.querySelectorAll("[data-pick]")) button.ariaPressed = has(button.dataset.pick, button.value);
    for (const button of box.querySelectorAll("[data-seed]")) button.ariaPressed = alike(button.dataset.seed, now.brand.primaryColor);
    // what is in force, beside the title of its row
    const run = ++turn; // names come async: only the latest count
    const says = (row, text) => !omit(row) && Promise.resolve(text).then((text) => { if (run === turn) $(`[data-row=${row}] .-now`).textContent = text; });
    says("nav", LABELS.nav[now.design.nav]);
    says("font", now.design.heading || LABELS.pair.brand);
    says("shape", LABELS.shape[now.design.shape]);
    says("width", LABELS.width[now.design.width]);
    for (const key of ["back", "hero", "field"]) says(key, Promise.all(words(now.design[key]).map((word) => LABELS[key][word])).then((names) => names.join(", ")));
    says("colors", PALETTES[taken()] ?? "");
    keep();
  };
  const logo = (src) => {
    for (const brand of page.querySelectorAll(".-brand")) {
      brand.querySelector("img")?.remove();
      if (src) brand.prepend(Object.assign(new Image(), { src, alt: "" }));
    }
    const img = $(".-drop img");
    img.hidden = !src;
    $(".-drop svg").style.display = $(".-drop span").style.display = src ? "none" : "";
    $(".-remove").hidden = $("fieldset.-brand").hidden = !src; // nothing to choose without one
    if (src) img.src = src;
  };

  // ── Colors
  // Colors taken from the suggestions follow a new logo, colors set by hand stay. What they are shows by itself:
  // they still are one of the suggestions.
  let offered = {}, source; // source: the colors they are made from
  const taken = () => Object.keys(offered).find((key) => Object.keys(COLORS).every((color) => alike(offered[key][color], now.brand[color])));
  const offer = (main, second) => {
    offered = palettes(main, second);
    source = [main, second];
    const into = $(".-palettes div");
    into.replaceChildren(...Object.entries(offered).map(([key, p]) => {
      const button = Object.assign(document.createElement("button"), { type: "button", className: "-tile u2-unstyle" });
      button.dataset.palette = key;
      button.style.background = p.backgroundColor;
      button.append(...swatches(p));
      const label = document.createElement("span");
      PALETTES[key].then((text) => { label.textContent = text; button.title = text; });
      button.append(label);
      return button;
    }));
  };
  const take = (colors) => {
    Object.assign(now.brand, colors);
    for (const key in colors) touched.add(key);
    change(paint);
    sync();
  };

  // ── Back to what was there before
  const past = [];
  let settled; // what is there since the last change
  const state = () => ({ css: now.css, source: sheet?.value, design: { ...now.design }, brand: { ...now.brand }, touched: [...touched], logo: now.logo, from: source, texts: now.texts });
  const same = (a, b) => a.css === b.css && a.logo === b.logo && JSON.stringify([a.design, a.brand, a.touched.sort(), a.texts]) === JSON.stringify([b.design, b.brand, b.touched.sort(), b.texts]);
  /** After every change: whatever is different now is a step. */
  const keep = () => {
    const is = state();
    if (settled && !same(settled, is)) past.push(settled);
    settled = is;
    $(".-undo").hidden = !past.length;
  };
  const undo = () => {
    const last = settled = past.pop();
    $(".-looks").replaceChildren();
    if (last.logo !== now.logo) setLogo(last.logo);
    showCss(last.css, last.source);
    write(last.texts);
    now.design.ink = last.design.ink;
    tell();
    return wear(last);
  };

  // ── Texts: on the page at once, stored with the rest. What the owner writes by hand meanwhile is theirs
  const written = new Map(); // text id: what was there before, and what was put there
  const write = (texts) => {
    now.texts = {};
    for (const el of page.querySelectorAll(TEXTS)) {
      const id = el.getAttribute("cmstxt"), known = written.get(id);
      if (known && el.innerHTML !== known.put) continue;
      if (!known && !(id in texts)) continue;
      const before = known?.before ?? el.innerHTML;
      el.innerHTML = texts[id] ?? before;
      written.set(id, { before, put: el.innerHTML });
      if (id in texts) now.texts[id] = texts[id];
    }
  };

  // ── Three ways to a design: described, from the logo, by chance. Each changes many choices at once, and says so
  /** What just happened, else what is going to. */
  const tell = async (text) => {
    $(".-said").textContent = await (text ?? t`This changes the choices below. You can undo it.`);
  };
  const setLogo = (value) => { // undefined: the stored one
    now.logo = value;
    $("[name=logo]").value = "";
    logo(value === undefined ? stored.logo : value);
  };
  const choose = async (file) => {
    if (!file?.type.startsWith("image/")) return;
    return wearLogo(await dataUrl(file), untouched() ? "clear" : taken());
  };
  /** `kind`: the suggestion to take its colors from, if they shall be the page's. */
  const wearLogo = async (src, kind) => {
    const rgba = await pixels(src), colors = dominant(rgba);
    now.logo = src;
    now.design.ink = isDark(rgba) ? "dark" : "any";
    change(() => { logo(src); paint(); });
    if (!colors.length) { sync(); return tell(t`The logo is in place.`); }
    offer(...colors);
    if (kind) { take(offered[kind]); return tell(t`The colors are those of the logo now.`); }
    sync();
    await tell(t`Your own colors stay. Those of the logo are among the suggestions for colors.`);
  };

  // ── Wishes: a model weighs the choices, the likeliest look is on the page at once, the others are one click away
  let looks = [], base; // base: the look the suggestions start from
  const look = ({ design, color, palette, css, source }) => {
    if (css) return { ...base, css, source };
    if (stored.modern) design = basics(design);
    const next = { design: { ...base.design, ...design }, brand: base.brand, touched: base.touched };
    if (!color && !palette) return next;
    const { primaryColor, accentColor } = base.brand;
    const all = color ? palettes(color) : palettes(primaryColor, accentColor);
    return { ...next, from: color ? [color] : [primaryColor, accentColor], brand: all[palette ?? base.palette ?? "clear"], touched: Object.keys(COLORS) };
  };
  const wear = async ({ design, brand, touched: own, from, css, source }) => {
    if (css) showCss(css, source);
    now.design = { ...design, ink: now.design.ink }; // the logo's, which may have changed since
    now.brand = { ...brand };
    if (from) offer(...from);
    await ready();
    const gone = [...touched].filter((key) => !own.includes(key));
    touched.clear();
    for (const key of own) touched.add(key);
    change(() => {
      for (const key of gone) root.style.removeProperty(COLORS[key]);
      paint();
    });
    sync();
  };
  const press = (button) => { for (const b of box.querySelectorAll("[data-look]")) b.ariaPressed = b === button; };
  const wish = async () => {
    const button = $(".-suggest"), text = $("[name=wish]").value.trim();
    if (!text || button.disabled) return;
    button.disabled = true;
    await tell(t`One moment …`);
    try {
      let old = {};
      if (/\p{L}\.[a-z]{2,}/u.test(text)) { // maybe an address, the server knows
        old = await node.api.post({ do: "visit", wish: text }) ?? {};
        if (bar !== box) return; // closed meanwhile
        if (old.failed) return tell(t`This website can't be read. Describe it in your own words.`);
        if (old.logo && $(".-drop img").hidden) await wearLogo(old.logo, "clear").catch(() => {}); // no picture the browser knows
        await tell(t`One moment …`);
      }
      const structure = [...page.querySelectorAll("#content > div > section")].map((section, i) =>
        "section " + (i + 1) + ": " + [...section.querySelectorAll("h1,h2,h3,p,.u2-grid,cms-image")].map(el => el.matches(".u2-grid") ? ".u2-grid" : el.localName).join(", ")).join(". ");
      const { suggestions, whole } = await node.api.post({ do: "suggest", page: structure, wish: text, about: old.about, design: now.design, logo: !$(".-drop img").hidden });
      if (bar !== box) return;
      if (!suggestions.length) return tell(t`The AI can't answer right now. Please try again later.`);
      base = { ...state(), palette: taken() };
      looks = suggestions.map(look);
      const title = await t`Suggestion`;
      $(".-looks").replaceChildren(...looks.length > 1 ? looks.map(({ design, brand }, i) => {
        const tile = Object.assign(document.createElement("button"), { type: "button", className: "-tile u2-unstyle", ariaLabel: `${title} ${i + 1}` });
        const sample = Object.assign(document.createElement("b"), { textContent: "Aa" }), font = design.heading;
        tile.dataset.look = i;
        tile.dataset.scheme = design.scheme;
        tile.style.setProperty("--paper", brand.backgroundColor);
        if (font) load(font, fonts[font]).then(() => { sample.style.fontFamily = `"${family(font, fonts[font])}"`; });
        tile.append(sample, ...swatches(brand));
        return tile;
      }) : []);
      press($("[data-look]"));
      await wear(looks[0]);
      if (!whole || !$("[name=texts]")?.checked) return tell(t`The design has changed.`);
      await tell(t`The design has changed. Now the texts are being written …`);
      const { texts } = await node.api.post({ do: "write", wish: text, about: old.about });
      if (bar !== box) return;
      if (!Object.keys(texts).length) return tell(t`The design has changed. The texts could not be written, please try again later.`);
      change(() => write({ ...now.texts, ...texts }));
      sync();
      await tell(t`Design and texts have changed. Read the texts through: only you know whether everything is right.`);
    } catch (e) {
      tell();
      throw e;
    } finally { button.disabled = false; }
  };

  /** A design by chance; a logo keeps its colors. */
  const surprise = async () => {
    const { design, color, palette } = chance();
    base = { ...state(), palette: taken() };
    looks = [];
    $(".-looks").replaceChildren();
    const next = look({ design, palette, ...$(".-drop img").hidden && { color } });
    if (toOklch(next.brand.backgroundColor)[0] < .5) next.design.scheme = "dark"; // as when it is chosen by hand
    await wear(next);
    await tell(t`The design has changed.`);
  };

  // ── Fonts: the chosen ones and whatever of the list comes into view
  let role = "heading"; // whose font the list chooses
  const list = $(".-list"), popover = $("#studio-fonts");
  const seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) if (isIntersecting) {
      seen.unobserve(target);
      const font = target.querySelector("input").value;
      if (font) load(font, fonts[font]).then(() => { target.style.fontFamily = `"${family(font, fonts[font])}"`; });
    }
  }, { root: list });
  const find = () => {
    const words = $("[name=find]").value.trim().toLowerCase(), kind = $("[name=kind]").value;
    for (const label of list.children) {
      const font = label.firstChild.value;
      label.hidden = font ? (words ? !font.toLowerCase().includes(words) : !fonts[font].includes(kind)) : !!words;
    }
  };
  popover.addEventListener("beforetoggle", async (e) => {
    if (e.newState !== "open") return;
    if (!list.children.length) for (const font of ["", ...Object.keys(fonts)]) {
      const label = document.createElement("label"), name = document.createElement("span");
      label.append(Object.assign(document.createElement("input"), { type: "radio", name: "font", value: font }), name);
      if (font) name.textContent = font;
      else LABELS.pair.brand.then((text) => { name.textContent = text; });
      list.append(label);
      seen.observe(label);
    }
    $("[name=find]").value = "";
    $("[name=kind]").value = "*";
    for (const input of list.querySelectorAll("input")) input.checked = input.value === now.design[role];
    if (now.design[role] && !fonts[now.design[role]].includes("*")) $("[name=kind]").value = "";
    find();
    $("#studio-fonts h2").textContent = await (role === "heading" ? t`Headings` : t`Text`);
    requestAnimationFrame(() => list.querySelector(":checked")?.parentNode.scrollIntoView({ block: "center" }));
  });

  const closing = new AbortController(), { signal } = closing;
  const on = (type, fn) => box.addEventListener(type, (e) => Promise.resolve(fn(e)).catch((err) => ui.alert(err.message)), { signal });
  on("input", ({ target }) => {
    if (target.name === "find") return find();
    if (target.name in COLORS) {
      now.brand[target.name] = target.value;
      touched.add(target.name);
      if (target.name === "backgroundColor") {
        if (isNight(target.value)) now.design.scheme = "dark";
        else if (now.design.scheme === "dark") now.design.scheme = "light";
      }
      paint(); // dragging in the picker: no transition
    }
  });
  on("change", async ({ target }) => {
    const { name, value } = target;
    if (name === "logo") return choose(target.files[0]);
    if (name === "kind") { $("[name=find]").value = ""; return find(); }
    if (name in COLORS) {
      if (name === "primaryColor" && $(".-drop img").hidden) offer(value); // with a logo, its suggestions stay
      return sync();
    }
    if (name === "font") now.design[role] = value;
    else if (name === "pair") [now.design.heading, now.design.text] = PAIRS[value];
    else if (name in MANY) {
      now.design[name] = target.checked ? add(name, now.design[name], value) : words(now.design[name]).filter((word) => word !== value).join(" ");
    }
    else if (name in CHECKS) now.design[name] = target.checked ? "yes" : "no";
    else if (name in CHOICES) now.design[name] = value;
    else return;
    if (name === "scheme" && value !== "dark" && isNight(now.brand.backgroundColor)) { // a light page needs light paper
      now.brand.backgroundColor = "#ffffff";
      touched.add("backgroundColor");
    }
    sync();
    if (name === "font" || name === "pair") await ready();
    change(paint);
  });
  const ready = () => Promise.all([now.design.heading, now.design.text].filter(Boolean).map((font) => load(font, fonts[font])));
  on("click", async (e) => {
    role = e.target.closest("[data-for]")?.dataset.for ?? role; // before the list opens
    const palette = e.target.closest("[data-palette]"), seed = e.target.closest("[data-seed]"), file = e.target.closest("[data-key]");
    const tile = e.target.closest("[data-look]");
    if (tile) { press(tile); return wear(looks[tile.dataset.look]); }
    const more = e.target.closest(".-more"), pick = e.target.closest("[data-pick]");
    if (more) return toggle(more.closest(".-row"), e.detail === 0);
    if (e.target.closest(".-done")) return shut(true);
    if (pick?.dataset.pick in MANY) { // to look through them: one takes the place of the other, together they go beside the row
      now.design[pick.dataset.pick] = now.design[pick.dataset.pick] === pick.value ? "" : pick.value;
      sync();
      return change(paint);
    }
    if (pick) return box.querySelector(`input[name="${pick.dataset.pick}"][value="${pick.value}"]`).click();
    if (e.target.closest(".-preview, .-previous")) {
      const source = e.target.closest(".-previous") ? stored.sheet.previous : sheet.value;
      const { css } = await node.api.post({ do: "preview", css: source });
      if (box !== bar) return;
      showCss(css, source);
      return sync();
    }
    if (e.target.closest(".-suggest")) return wish();
    if (e.target.closest(".-chance")) return surprise();
    if (e.target.closest(".-undo")) return undo();
    if (palette) return take(offered[palette.dataset.palette]);
    if (seed) { offer(seed.dataset.seed); return take(offered.clear); }
    if (file) { // created before the editor asks for it
      e.preventDefault();
      const tab = open("about:blank", "_blank");
      return node.api.post({ do: "open", key: file.dataset.key }).then(() => tab && (tab.location.href = file.href), () => tab?.close());
    }
    if (e.target.closest(".-remove")) {
      now.design.ink = "any";
      now.logo = null;
      change(() => { setLogo(null); paint(); });
      sync();
      return tell(t`The logo is removed.`);
    }
    if (e.target.closest(".-cancel")) {
      for (const key of touched) root.style.removeProperty(COLORS[key]);
      showCss();
      now.design = before.design;
      change(() => {
        touched.clear();
        write({});
        paint();
        for (const [name] of fontVars(now.design, fonts)) root.style.removeProperty(name); // the page's own are back
        if (now.logo !== undefined) page.querySelectorAll(".-brand").forEach((el, i) => {
          el.querySelector("img")?.remove();
          if (before.images[i]) el.prepend(before.images[i]);
        });
      });
      close();
    }
  });

  // ── The rows: the mouse opens what is beside one, a click keeps it open; by keyboard and touch it is the click alone
  let shown, kept = false, timer;
  const shut = (back) => {
    clearTimeout(timer);
    if (!shown) return;
    const more = shown.querySelector(".-more");
    shown.querySelector(".-all").hidePopover();
    more.ariaExpanded = "false";
    shown = undefined;
    kept = false;
    if (back) more.focus();
  };
  const unfold = (row) => {
    clearTimeout(timer);
    if (row === shown || row.querySelector(".-more").disabled) return;
    shut();
    shown = row;
    const all = row.querySelector(".-all");
    all.showPopover();
    row.querySelector(".-more").ariaExpanded = "true";
    all.style.insetBlockStart = innerWidth > 800 ? `${Math.max(8, Math.min(row.getBoundingClientRect().top, innerHeight - all.offsetHeight - 8))}px` : "";
    sample(all);
  };
  const toggle = (row, keyboard) => {
    if (row === shown && kept) return shut();
    unfold(row);
    kept = true;
    if (keyboard) row.querySelector(".-all .-body :is(input, button)")?.focus();
  };
  const busy = () => kept || popover.matches(":popover-open") || box.getRootNode().activeElement?.type === "color"; // a color picker is a window of its own
  on("pointerover", (e) => {
    if (e.pointerType !== "mouse" || innerWidth <= 800) return;
    const row = e.target.closest(".-row");
    clearTimeout(timer);
    if (busy() || row === shown) return;
    timer = row ? setTimeout(unfold, shown ? 220 : 90, row) : setTimeout(shut, 500); // on the way into it, other rows are crossed
  });
  on("pointerleave", (e) => {
    clearTimeout(timer);
    if (e.pointerType === "mouse" && !busy()) timer = setTimeout(shut, 500);
  });
  on("focusout", (e) => {
    const all = shown?.querySelector(".-all");
    if (all?.contains(e.target) && e.relatedTarget && !shown.contains(e.relatedTarget) && !popover.contains(e.relatedTarget)) shut();
  });
  document.addEventListener("pointerdown", (e) => { if (!e.composedPath().includes(box)) shut(); }, { signal });
  on("keydown", (e) => {
    if (e.key === "Escape" && shown && !popover.matches(":popover-open")) { e.stopPropagation(); return shut(true); }
    if (e.target.name !== "wish" || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    return wish();
  });
  on("dragover", (e) => e.preventDefault());
  on("drop", (e) => { e.preventDefault(); return choose(e.dataTransfer.files[0]); });
  on("submit", async (e) => {
    e.preventDefault();
    const button = $("[type=submit]");
    button.disabled = true;
    write(now.texts); // without those changed by hand since
    try {
      await node.api.post({
        ...(sheet && sheet.value !== stored.sheet.current && { css: sheet.value, before: stored.sheet.current }),
        do: "save", design: now.design, brand: Object.fromEntries([...touched].map((key) => [key, now.brand[key]])),
        ...(now.logo !== undefined && { logo: now.logo }),
        ...(Object.keys(now.texts).length && { texts: now.texts }),
      });
      close(); // the page is already what was stored
      if (sheet && (now.css !== undefined || sheet.value !== stored.sheet.current)) location.reload();
    } finally { button.disabled = false; }
  });

  // ── Beside the page, not over it
  const close = () => {
    clearTimeout(timer);
    closing.abort();
    seen.disconnect();
    bar.remove();
    bar = undefined;
    root.style.removeProperty("margin");
    box.dispatchEvent(new Event("close"));
  };
  /** The pairs in their own font, once they are to be seen. */
  const sample = (within) => {
    for (const el of within.querySelectorAll("[data-pair]")) {
      const [font] = PAIRS[el.dataset.pair];
      if (font) load(font, fonts[font]).then(() => { el.style.fontFamily = `"${family(font, fonts[font])}"`; });
    }
  };
  await styled;
  ui.append(bar);
  bar.showPopover();
  const fit = () => { root.style.margin = innerWidth > 800 ? `0 0 0 ${box.offsetWidth}px` : `0 0 ${box.offsetHeight}px`; }; // beside the page, on a phone below it
  fit();
  addEventListener("resize", () => { shut(); fit(); }, { signal });
  logo(stored.logo);
  await tell();
  const colors = stored.logo ? await pixels(stored.logo).then(dominant).catch(() => []) : [];
  offer(...colors.length ? colors : [now.brand.primaryColor, stored.brand.accentColor ? now.brand.accentColor : undefined]);
  sync();
  ready();
  sample($("[data-row=font] .-first"));
  ($("[name=wish]") ?? $("[name=logo]")).focus({ preventScroll: true });
}

const isNight = (color) => toOklch(color)[0] < .5;

/** A font for this visit; after saving, the page links its stylesheets itself. */
const load = async (font, info) => {
  const name = family(font, info);
  if ([...document.fonts].some((face) => face.family.replaceAll('"', "") === name)) return;
  await Promise.all(samples(font, info).map(([url, weight]) => {
    const face = new FontFace(name, `url(${url})`, { weight });
    document.fonts.add(face);
    return face.load().catch(() => {});
  }));
};

const canvas = (width, height) => Object.assign(document.createElement("canvas"), { width, height }).getContext("2d", { willReadFrequently: true });

async function pixels(src) {
  const img = Object.assign(new Image(), { src }), size = 96;
  await img.decode();
  const c = canvas(size, size);
  c.drawImage(img, 0, 0, size, size); // squeezed: only the amounts count
  return c.getImageData(0, 0, size, size).data;
}

const dataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

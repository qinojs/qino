// The setup bar: choices beside the real page, which shows each one at once. Nothing is stored before "Apply".
import { api } from "@qino/pub/api.js";
import { ctx } from "@qino/pub/qino.js";
import { html } from "@qino/pub/html.js";
import { t as tAll } from "@qino/pub/t.js";

import { check, publicPage } from "./check.js";
import { alike, dominant, hex, isDark, palettes, toOklch } from "./colors.js";
import { CHOICES, COLORS, family, fontVars, HUES, PAIRS, samples } from "./design.js";
import { fitTitle } from "./title.js";

const t = tAll.in("cms.layout.studio.1");

const TITLES = {
  nav: t`Position`, scheme: t`Light or dark`, brand: t`Logo and name`, pair: t`Pairs`,
};
const LABELS = {
  nav: { top: t`Top`, center: t`Centered`, side: t`Side`, float: t`Floating`, menu: t`Menu button` },
  scheme: { light: t`Light`, dark: t`Dark`, auto: t`By device` },
  brand: { both: t`Both`, logo: t`Only logo` },
  pair: { brand: t`Standard`, clear: t`Clear`, soft: t`Soft`, elegant: t`Elegant`, classic: t`Classic`, technical: t`Technical`,
    playful: t`Playful`, handmade: t`Handmade`, graceful: t`Graceful`, rustic: t`Rustic`, poster: t`Poster` },
};
/** The two colors of a palette, as dots. */
const swatches = (palette) => [palette.primaryColor, palette.accentColor].map((color) => {
  const dot = Object.assign(document.createElement("i"), { className: "-dot" });
  dot.style.background = color;
  return dot;
});
/** Yes or no. */
const CHECKS = { stick: t`Stays visible when scrolling`, up: t`Button to the top` };
const PALETTES = { clear: t`Clear`, tinted: t`Tinted`, warm: t`Warm`, strong: t`Strong`, swapped: t`Swapped` };
const COLOR_NAMES = { primaryColor: t`Main color`, accentColor: t`Accent`, backgroundColor: t`Background` };
const KINDS = { "*": t`Recommended`, "": t`All`, s: t`Sans serif`, r: t`Serif`, d: t`Display`, h: t`Handwriting`, m: t`Monospace` };
/** What a row of the bar offers at once, the rest is beside it. */
const FIRST = {
  color: ["forest", "blue", "violet", "terracotta", "honey", "black"], nav: ["top", "center", "side"],
  pair: ["clear", "soft", "elegant", "classic"],
};

/** The texts of the page that can be written. */
const TEXTS = "#content [cmstxt][contenteditable]";

let bar; // one at a time

/** Even on the first visit, rewriting the page is a separate choice. */
export async function open(id) {
  if (bar) return;
  const page = document.querySelector("#container.studio"), ui = cms.panelRoot;
  if (!page) return ui.alert(t`Open a page that uses this layout first.`);
  bar = Object.assign(document.createElement("form"), { id: "studio-setup", className: "u2-card", popover: "manual" });
  try {
    const node = api.cms.node(id);
    const stored = await node.api.post({ do: "get" });
    if (!stored) return bar = undefined;
    await show(node, stored, page, ui);
    return bar;
  } catch (e) {
    bar.remove();
    bar = undefined;
    throw e;
  }
}

let styled; // once: the root keeps the sheet

/** In the CMS's shadow root: it has the look of the CMS, and the design changed here does not reach it. */
async function show(node, stored, page, ui) {
  const root = document.documentElement, box = bar;
  styled ??= ui.host.addStyle("cms.layout.studio.1/pub/setup.css");
  const fonts = await fetch(new URL("fonts.json", import.meta.url)).then((r) => r.json());

  const radios = (key, draw) => html.async`<fieldset class="-choice -${key}"><legend>${TITLES[key]}</legend><div>${
    Object.keys(LABELS[key]).map((value) => html.async`<label title="${LABELS[key][value]}"><input type=radio name="${key}" value="${value}">${draw?.(value)}<span>${LABELS[key][value]}</span></label>`)
  }</div></fieldset>`;
  const check = (key) => html.async`<label class="-check -${key}"><input type=checkbox name="${key}"><span>${CHECKS[key]}</span></label>`;
  const drawn = {
    nav: (value) => html`<i class="-mini -${value}" aria-hidden=true><b></b><em></em></i>`,
    pair: (value) => html`<i class=-sample data-pair="${value}" aria-hidden=true>Aa</i>`,
  };
  const dots = (hues) => html`<div class=-seeds>${hues.map((hue) => html`<button type=button class="-dot u2-unstyle" data-seed="${HUES[hue]}" style="background:${HUES[hue]}" aria-label="${HUES[hue]}"></button>`)}</div>`;
  const first = (key) => html.async`<div class=-first>${FIRST[key].map((value) =>
    html.async`<button type=button class="-tile u2-unstyle" data-pick="${key}" value="${value}" title="${LABELS[key][value]}" aria-label="${LABELS[key][value]}">${drawn[key](value)}</button>`)}</div>`;
  /** A row: a few choices at once, all of them beside it. */
  const row = (key, title, some, all) => html.async`<section class=-row data-row="${key}">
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
        ${stored.ai && stored.sheet ? html.async`<h3>${t`Get a design suggested`}</h3>
        <div class=-wish>
          <textarea name=wish rows=2 maxlength=1000 aria-label="${t`Describe your website`}" placeholder="${t`Describe the site or give its old address.`}"></textarea>
          <button type=button class=-suggest title="${t`Suggest a design`}" aria-label="${t`Suggest a design`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
        </div>
        ${stored.models.length ? html.async`<select name=model aria-label="${t`Model`}">${stored.models.map((name) => html`<option>${name}`)}</select>` : ""}
        <button type=button class="-think -tile u2-unstyle">${t`Show ideas first`}</button>
        <div class=-ideas></div>
        ${page.querySelector(TEXTS) ? html.async`<label class="-check -texts"><input type=checkbox name=texts><span>${t`Write the texts of this page too`}</span></label>` : ""}` : ""}
        <div class=-logo>
          <label class="-drop -tile"><input type=file name=logo accept="image/*"><img alt="" hidden><svg viewBox="0 0 24 24" aria-hidden=true><path d="M12 16V5M7 10l5-5 5 5M5 19h14" /></svg><span>${t`Choose logo`}</span></label>
          <button type=button class="-remove u2-unstyle" title="${t`Remove logo`}" aria-label="${t`Remove logo`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="m7 7 10 10M17 7 7 17" /></svg></button>
        </div>
        <p class="-note -said" role=status></p>
      </section>
      <h3 class=-part>${t`Choose yourself`}</h3>
      ${row("colors", t`Colors`, dots(FIRST.color), html.async`
        ${dots(Object.keys(HUES))}
        <fieldset class=-palettes><legend>${t`Suggestions`}</legend><div></div></fieldset>
        ${radios("scheme")}
        <div class=-colors>${Object.keys(COLORS).map((key) => html.async`<label><input type=color name="${key}"><span>${COLOR_NAMES[key]}</span></label>`)}</div>`)}
      ${row("font", t`Font`, first("pair"), html.async`
        ${radios("pair", drawn.pair)}
        <div class=-own>
          <button type=button class="-tile u2-unstyle" popovertarget=studio-fonts data-for=heading><span>${t`Headings`}</span><b></b></button>
          <button type=button class="-tile u2-unstyle" popovertarget=studio-fonts data-for=text><span>${t`Text`}</span><b></b></button>
        </div>`)}
      ${row("nav", t`Navigation`, first("nav"), html.async`
        ${radios("nav", drawn.nav)}
        ${check("stick")}
        ${radios("brand")}${check("up")}`)}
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
    source: stored.sheet?.current,
    brand: Object.fromEntries(Object.entries(COLORS).map(([key, name]) => [key, inForce(name)])),
    logo: undefined, // untouched; else a data url, or null for none
    texts: {}, // new words by text id
  };
  const sheet = $("[name=css]"), preview = document.createElement("style");
  const original = stored.sheet && [...document.querySelectorAll("link[rel=stylesheet]")].find(link =>
    new URL(link.href).pathname === new URL(stored.cssUrl, location.href).pathname);
  const sections = () => [...page.querySelectorAll('#content > div > section[qcms-mod="cont.section"]')];
  const ids = (nodes = sections()) => nodes.map(el => Number(el.getAttribute("qcms-id")));
  const showCss = (css, source = stored.sheet?.current) => {
    if (!sheet) return;
    sheet.value = now.source = source;
    now.css = css;
    if (original) original.disabled = css !== undefined;
    preview.remove();
    if (css) {
      preview.textContent = css;
      document.head.append(preview);
    }
    fitTitle(page);
  };
  const touched = new Set(); // a color nobody chose stays the layout's
  const untouched = () => !touched.size && !Object.values(stored.brand).some(Boolean);
  const images = [...page.querySelectorAll(".-brand")].map((el) => el.querySelector("img")?.cloneNode());

  /** A soft passage from one look to the next, where the browser has it and motion is welcome. */
  const change = (fn) => {
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return fn();
    document.startViewTransition(fn).ready.catch(() => {}); // skipped by the next one
  };
  const paint = () => {
    for (const key of Object.keys(CHOICES)) page.dataset[key] = now.design[key];
    for (const key of touched) root.style.setProperty(COLORS[key], now.brand[key]);
    for (const [name, value] of fontVars(now.design, fonts)) root.style.setProperty(name, value);
    fitTitle(page);
  };
  const pair = () => Object.keys(PAIRS).find((key) => PAIRS[key][0] === now.design.heading && PAIRS[key][1] === now.design.text);
  const has = (key, value) => value === (key === "pair" ? pair() : now.design[key]);
  let turn = 0;
  const sync = () => {
    for (const key in LABELS) for (const input of box.querySelectorAll(`[name="${key}"]`))
      input.checked = has(key, input.value);
    for (const [key, value] of Object.entries(now.brand)) $(`[name="${key}"]`).value = value;
    for (const key in CHECKS) $(`[name=${key}]`).checked = now.design[key] === "yes";
    $(".-check.-stick").hidden = ["side", "float"].includes(now.design.nav); // they always stay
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
    const says = (row, text) => Promise.resolve(text).then((text) => { if (run === turn) $(`[data-row=${row}] .-now`).textContent = text; });
    says("nav", LABELS.nav[now.design.nav]);
    says("font", now.design.heading || LABELS.pair.brand);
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
  const state = () => ({ ...now, design: { ...now.design }, brand: { ...now.brand }, touched: [...touched], from: source });
  const same = (a, b) => a.css === b.css && a.logo === b.logo && JSON.stringify([a.design, a.brand, a.touched.sort(), a.texts]) === JSON.stringify([b.design, b.brand, b.touched.sort(), b.texts]);
  /** After every change: whatever is different now is a step. */
  const keep = () => {
    const is = state();
    if (settled && !same(settled, is)) past.push(settled);
    settled = is;
    $(".-undo").hidden = !past.length;
  };
  const undo = async () => {
    const last = settled = past.pop();
    if (last.logo !== now.logo) setLogo(last.logo);
    showCss(last.css, last.source);
    write(last.texts);
    now.design = { ...last.design }; // also restore the logo's ink, which may have changed since
    now.brand = { ...last.brand };
    if (last.from) offer(...last.from);
    tell();
    await ready();
    if (bar !== box || settled !== last) return;
    for (const key of touched) if (!last.touched.includes(key)) root.style.removeProperty(COLORS[key]);
    touched.clear();
    for (const key of last.touched) touched.add(key);
    change(paint);
    sync();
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

  /** What just happened, else what is going to. */
  const tell = async (text) => {
    $(".-said").textContent = await (text ?? t`Check the preview before applying.`);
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

  /** Asks until it is done. Undefined if there is no answer, or the bar was closed. */
  const job = async (order) => {
    const { id } = await node.api.post(order), from = Date.now();
    while (true) {
      await new Promise((done) => setTimeout(done, 1500));
      if (bar !== box) return;
      const seconds = Math.round((Date.now() - from) / 1000), state = await node.api.post({ do: "job", id });
      if (bar !== box) return;
      if (state?.result) return { ...state.result, seconds };
      if (!state || state.done) {
        const sorry = await t`The AI can't answer right now. Please try again later.`;
        await tell(state?.error && stored.models.length ? `${sorry} (${state.error})` : sorry);
        return;
      }
      await tell(`${await t`One moment …`} ${seconds} s`);
    }
  };

  /** Another document gets what is chosen here but not stored. */
  const dress = async (doc) => {
    doc.documentElement.style.cssText = root.style.cssText;
    Object.assign(doc.querySelector("#container").dataset, page.dataset);
    await Promise.all([now.design.heading, now.design.text].filter(Boolean).map((font) => load(font, fonts[font], doc)));
  };

  /** `want`: "ideas" for some to choose from, or the one chosen. */
  const wish = async (want) => {
    const buttons = box.querySelectorAll(".-suggest, .-think, .-idea"), text = $("[name=wish]").value.trim();
    if (!text || buttons[0].disabled) return;
    for (const button of buttons) button.disabled = true;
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
      const own = ids(), visitor = await publicPage(own);
      const order = { sections: own, current: now.source, html: snapshot(visitor?.page ?? page), wish: text, about: old.about, model: $("[name=model]")?.value };
      if (want === "ideas") {
        const found = await job({ do: "ideas", ...order });
        if (!found) return;
        $(".-ideas").replaceChildren(...found.ideas.map(({ means, title, text }) => {
          const el = Object.assign(document.createElement("button"), { type: "button", className: "-idea -tile u2-unstyle" });
          el.dataset.idea = [means, title, text].join(" | ");
          el.append(Object.assign(document.createElement("b"), { textContent: title }), Object.assign(document.createElement("small"), { textContent: means }), Object.assign(document.createElement("span"), { textContent: text }));
          return el;
        }));
        return tell(t`Choose an idea, it becomes the design.`);
      }
      const drawn = await job({ do: "suggest", ...order, idea: want });
      if (!drawn) return;
      let { css, source } = drawn;
      const { fonts: pair } = drawn;
      if (pair) {
        Object.assign(now.design, pair);
        await ready();
        if (bar !== box) return;
        paint();
      }
      showCss(css, source);
      sync();
      const test = async (css) => visitor && css ? check(visitor.html, css, dress).catch((e) => (console.error(e), [])) : [];
      let problems = await test(css);
      if (problems.length) { // once more with what was measured, kept if it got better
        console.info("[studio]", problems);
        const better = await job({ do: "mend", ...order, current: source, problems });
        if (bar !== box) return;
        const left = better && await test(better.css);
        if (bar !== box) return;
        if (left?.length < problems.length) {
          ({ css, source } = better);
          drawn.seconds += better.seconds;
          console.info("[studio] left", problems = left);
          showCss(css, source);
          sync();
        }
      }
      if (!$("[name=texts]")?.checked) return tell(stored.models.length ? `${drawn.model}, ${drawn.seconds} s. ${drawn.idea}${problems.length ? ` (${problems.length} ⚠)` : ""}` : t`The design has changed.`);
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
    } finally { for (const button of buttons) button.disabled = false; }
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
    const more = e.target.closest(".-more"), pick = e.target.closest("[data-pick]");
    if (more) return toggle(more.closest(".-row"), e.detail === 0);
    if (e.target.closest(".-done")) return shut(true);
    if (pick) return box.querySelector(`input[name="${pick.dataset.pick}"][value="${pick.value}"]`).click();
    if (e.target.closest(".-preview, .-previous")) {
      const source = e.target.closest(".-previous") ? stored.sheet.previous : sheet.value;
      const result = await node.api.post({ do: "preview", css: source });
      if (box !== bar) return;
      showCss(result.css, result.source);
      return sync();
    }
    if (e.target.closest(".-suggest")) return wish();
    if (e.target.closest(".-think")) return wish("ideas");
    const idea = e.target.closest(".-idea");
    if (idea) {
      for (const el of box.querySelectorAll(".-idea")) el.ariaPressed = el === idea;
      return wish(idea.dataset.idea);
    }
    if (e.target.closest(".-undo")) return undo();
    if (palette) return take(offered[palette.dataset.palette]);
    if (seed) { offer(seed.dataset.seed); return take(offered.clear); }
    if (file) { // created before the editor asks for it
      e.preventDefault();
      const tab = window.open("about:blank", "_blank");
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
      now.design = stored.design;
      change(() => {
        touched.clear();
        write({});
        paint();
        for (const [name] of fontVars(now.design, fonts)) root.style.removeProperty(name); // the page's own are back
        if (now.logo !== undefined) page.querySelectorAll(".-brand").forEach((el, i) => {
          el.querySelector("img")?.remove();
          if (images[i]) el.prepend(images[i]);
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
    const changed = sheet && sheet.value !== stored.sheet.current;
    try {
      const result = await node.api.post({
        ...(changed && { css: sheet.value, before: stored.sheet.current }),
        do: "save", design: now.design, brand: Object.fromEntries([...touched].map((key) => [key, now.brand[key]])),
        ...(now.logo !== undefined && { logo: now.logo }),
        ...(Object.keys(now.texts).length && { texts: now.texts }),
      });
      if (!result?.done) return;
      close(); // the page is already what was stored
      if (changed || now.css !== undefined) location.reload();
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

/** The page for a model: what a selector can match and what is to be read. */
function snapshot(page) {
  const copy = page.cloneNode(true);
  for (const el of copy.querySelectorAll("script, style, template, link, .qgCMS")) el.remove();
  for (const el of copy.querySelectorAll("u2-textfit")) el.replaceWith(...el.childNodes);
  for (const el of copy.querySelectorAll("svg")) el.replaceChildren();
  for (const el of [copy, ...copy.querySelectorAll("*")]) for (const { name } of [...el.attributes])
    if (!/^(?:id|class|type|name|alt|open|popover|aria-current|u2-skin|qcms-(?:id|mod|name)|data-(?:nav|stick|scheme|brand|up))$/.test(name)) el.removeAttribute(name);
  return copy.outerHTML.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").replace(/> </g, ">\n<");
}

const isNight = (color) => toOklch(color)[0] < .5;

/** A font for this visit; after saving, the page links its stylesheets itself. */
const load = async (font, info, doc = document) => {
  const name = family(font, info);
  if ([...doc.fonts].some((face) => face.family.replaceAll('"', "") === name)) return;
  await Promise.all(samples(font, info).map(([url, weight]) => {
    const face = new doc.defaultView.FontFace(name, `url(${ctx.appUrl}uncdn/${url.slice("https://".length)})`, { weight });
    doc.fonts.add(face);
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

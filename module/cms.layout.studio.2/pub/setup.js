// The setup bar: a form beside the real page, which shows every change at once. The AI fills in the same form.
// Nothing is stored before "Apply".
import { api } from "@qino/pub/api.js";
import { ctx } from "@qino/pub/qino.js";
import { html } from "@qino/pub/html.js";
import { t as tAll } from "@qino/pub/t.js";

import { check, publicPage } from "./check.js";
import { alike, dominant, hex, isDark, palettes, toOklch } from "./colors.js";
import { COLORS, family, FONTS, GROUPS, HUES, isChoice, LAYERS, OPTIONS, samples, variables } from "./design.js";
import { sample } from "./sample.js";

const t = tAll.in("cms.layout.studio.2");

const TITLES = {
  colors: t`Colors`, type: t`Type`, space: t`Width and spacing`, shape: t`Shapes`, header: t`Header`, nav: t`Navigation`, footer: t`Footer`,
  controls: t`Buttons and fields`, surfaces: t`Cards and tables`,
};
const LAYER_NAMES = { base: t`Base values`, frame: t`Frame`, elements: t`Elements` };
const LABELS = {
  scheme: t`Light or dark`, brand: t`Logo and name`,
  size: t`Text size`, scale: t`Size of headings`, weight: t`Weight of headings`, spacing: t`Letter spacing of headings`, leading: t`Line height`, caps: t`Headings in capitals`,
  width: t`Width of the content`, gap: t`Distances`, space: t`Space between sections`,
  radius: t`Corners`, round: t`Corners of buttons and fields`, line: t`Lines`, shadow: t`Shadow`,
  head: t`Ground`, headline: t`Line below`, headwidth: t`Width`, headspace: t`Height`, logo: t`Size of the logo`, stick: t`Stays visible when scrolling`,
  nav: t`Position`, mark: t`Current page`, letters: t`Capitals`,
  foot: t`Ground`, footer: t`Arrangement`, footspace: t`Height`, up: t`Button to the top`,
  button: t`Buttons`, field: t`Fields`, card: t`Cards`, table: t`Tables`,
};
const VALUES = {
  light: t`Light`, dark: t`Dark`, auto: t`By device`, both: t`Both`, logo: t`Only logo`,
  top: t`Top`, center: t`Centered`, side: t`Side`, float: t`Floating`, menu: t`Menu button`,
  plain: t`Plain`, tint: t`Tinted`, color: t`Color`, line: t`Line`, pill: t`Area`, bold: t`Bold`,
  row: t`Row`, column: t`Column`, filled: t`Filled`, outline: t`Outline`, soft: t`Soft`, box: t`Box`,
  lines: t`Lines`, stripes: t`Stripes`, grid: t`Grid`, shadow: t`Shadow`,
};
const PALETTES = { clear: t`Clear`, tinted: t`Tinted`, warm: t`Warm`, strong: t`Strong`, swapped: t`Swapped` };
const COLOR_NAMES = { primaryColor: t`Main color`, accentColor: t`Accent`, backgroundColor: t`Background` };
const FONT_NAMES = { title: t`Title`, heading: t`Headings`, text: t`Text` };
const KINDS = { "*": t`Recommended`, "": t`All`, s: t`Sans serif`, r: t`Serif`, d: t`Display`, h: t`Handwriting`, m: t`Monospace` };

let bar; // one at a time

export async function open(id) {
  if (bar) return;
  const page = document.querySelector("#container.studio"), ui = cms.panelRoot;
  if (!page) return ui.alert(t`Open a page that uses this layout first.`);
  bar = Object.assign(document.createElement("form"), { id: "studio-setup", className: "u2-card", popover: "manual" });
  try {
    const node = api.cms.node(id), stored = await node.api.post({ do: "get" });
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
  styled ??= ui.host.addStyle("cms.layout.studio.2/pub/setup.css");
  const fonts = await fetch(new URL("fonts.json", import.meta.url)).then((r) => r.json());
  box.innerHTML = await markup(stored);
  const $ = (sel) => box.querySelector(sel);

  // ── The form, and what the page looked like before
  const now = {
    design: { ...stored.design },
    brand: Object.fromEntries(Object.entries(COLORS).map(([key, name]) => [key, inForce(name)])),
    own: [], // set by hand in this visit: the AI leaves it
    touched: [], // colors somebody chose; the others stay the layout's
    logo: undefined, // untouched; else a data url, or null for none
    source: stored.sheet?.current, css: undefined,
  };
  const preview = document.createElement("style");
  const linked = stored.sheet && [...document.querySelectorAll("link[rel=stylesheet]")].find((link) =>
    new URL(link.href).pathname === new URL(stored.cssUrl, location.href).pathname);
  const images = [...page.querySelectorAll(".-brand")].map((el) => el.querySelector("img")?.cloneNode());

  const dress = (doc) => {
    const to = doc.documentElement.style, container = doc.querySelector("#container");
    for (const key in OPTIONS) if (isChoice(key)) container.dataset[key] = now.design[key];
    for (const [key, name] of Object.entries(COLORS)) now.touched.includes(key) ? to.setProperty(name, now.brand[key]) : to.removeProperty(name);
    for (const [name, value] of variables(now.design, fonts)) to.setProperty(name, value);
    return Promise.all([...new Set(Object.keys(FONTS).map((role) => now.design[role]))].filter(Boolean).map((font) => load(font, fonts[font], doc)));
  };
  const putLogo = () => {
    const src = now.logo === undefined ? stored.logo : now.logo;
    if (now.logo !== undefined) for (const brand of page.querySelectorAll(".-brand")) {
      brand.querySelector("img")?.remove();
      if (src) brand.prepend(Object.assign(new Image(), { src, alt: "" }));
    }
    else page.querySelectorAll(".-brand").forEach((el, i) => { el.querySelector("img")?.remove(); if (images[i]) el.prepend(images[i]); });
    const img = $(".-drop img");
    img.hidden = !src;
    if (src) img.src = src;
    $(".-drop span").hidden = !!src;
    $(".-remove").hidden = $(".-choice.-brand").hidden = $(".-range.-logo").hidden = !src; // nothing to choose without one
  };
  const putCss = () => {
    if (linked) linked.disabled = now.css !== undefined;
    preview.textContent = now.css ?? "";
    document.head.append(preview); // the last one wins
    if ($("[name=css]")) $("[name=css]").value = now.source;
  };
  /** Page and form show what is in `now`. */
  const paint = () => {
    dress(document);
    for (const input of box.querySelectorAll(".-choice input")) input.checked = now.design[input.name] === input.value;
    for (const input of box.querySelectorAll(".-check input")) input.checked = now.design[input.name] === "yes";
    for (const input of box.querySelectorAll(".-range input")) {
      input.value = now.design[input.name];
      input.nextElementSibling.value = +(+now.design[input.name]).toFixed(2) + OPTIONS[input.name][3];
    }
    for (const key in COLORS) $(`[name=${key}]`).value = now.brand[key];
    for (const button of box.querySelectorAll("[data-font]")) {
      const font = now.design[button.dataset.font], name = button.querySelector("b");
      name.style.fontFamily = font && `"${family(font, fonts[font])}"`;
      name.textContent = font || "–";
    }
    for (const button of box.querySelectorAll("[data-seed]")) button.ariaPressed = alike(button.dataset.seed, now.brand.primaryColor);
    for (const button of box.querySelectorAll("[data-palette]")) button.ariaPressed = Object.keys(COLORS).every((key) => alike(offered[button.dataset.palette][key], now.brand[key]));
  };

  // ── Every change is a step back
  const past = [], copy = () => structuredClone(now);
  let last = copy();
  const done = () => {
    if (JSON.stringify(last) === JSON.stringify(now)) return;
    past.push(last);
    last = copy();
    $(".-undo").hidden = false;
  };
  /** A soft passage from one look to the next, where the browser has it and motion is welcome. */
  const change = (values = {}) => {
    const { logo, css } = now;
    Object.assign(now, values);
    const put = () => { paint(); if (now.logo !== logo) putLogo(); if (now.css !== css) putCss(); };
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) put();
    else document.startViewTransition(put).ready.catch(() => {}); // skipped by the next one
    done();
  };

  // ── Colors and logo
  let offered = {};
  const offer = async (main, second) => {
    offered = palettes(main, second);
    $(".-palettes").replaceChildren(...await Promise.all(Object.entries(offered).map(async ([key, palette]) => {
      const button = Object.assign(document.createElement("button"), { type: "button", className: "-tile u2-unstyle", title: await PALETTES[key] });
      button.dataset.palette = key;
      button.style.background = palette.backgroundColor;
      button.append(...[palette.primaryColor, palette.accentColor].map((color) => {
        const dot = Object.assign(document.createElement("i"), { className: "-dot" });
        dot.style.background = color;
        return dot;
      }), await PALETTES[key]);
      return button;
    })));
  };
  const wear = (colors) => change({ brand: { ...now.brand, ...colors }, touched: [...new Set([...now.touched, ...Object.keys(colors)])], design: ground(colors.backgroundColor) });
  /** Dark paper makes a dark page, and light paper a light one. */
  const ground = (paper) => ({ ...now.design, ...(paper && { scheme: isNight(paper) ? "dark" : now.design.scheme === "dark" ? "light" : now.design.scheme }) });
  const wearLogo = async (src) => {
    const rgba = await pixels(src), colors = dominant(rgba), own = now.touched.length || Object.values(stored.brand).some(Boolean);
    now.design.ink = isDark(rgba) ? "dark" : "any";
    if (colors.length) await offer(...colors);
    change({ logo: src });
    if (colors.length && !own) wear(offered.clear);
    await tell(!colors.length ? t`The logo is in place.` : own ? t`Your own colors stay. Those of the logo are among the suggestions for colors.` : t`The colors are those of the logo now.`);
  };
  const choose = async (file) => { if (file?.type.startsWith("image/")) await wearLogo(await dataUrl(file)); };

  // ── The sample page in place of the content
  const shown = document.createElement("div");
  shown.id = "studio-sample";
  shown.innerHTML = await sample(page.querySelector(".-brand span")?.textContent.trim() || document.title);
  shown.addEventListener("click", (e) => e.preventDefault());
  const content = page.querySelector("#content");
  const showSample = (on) => {
    on ? content.append(shown) : shown.remove();
    for (const el of content.children) if (el !== shown) el.style.display = on ? "none" : "";
    for (const button of box.querySelectorAll("[data-view]")) button.ariaPressed = (button.dataset.view === "sample") === on;
  };

  // ── The AI
  const tell = async (text) => { $(".-said").textContent = await (text ?? t`Check the preview before applying.`); };
  /** Asks until it is done. Undefined if there is no answer, or the bar was closed. */
  const job = async (order, doing) => {
    const { id } = await node.api.post(order), from = Date.now();
    while (true) {
      await new Promise((later) => setTimeout(later, 1500));
      if (bar !== box) return;
      const seconds = Math.round((Date.now() - from) / 1000), state = await node.api.post({ do: "job", id });
      if (bar !== box) return;
      if (state?.result) return { ...state.result, seconds };
      if (!state || state.done) {
        const sorry = await t`The AI can't answer right now. Please try again later.`;
        await tell(state?.error && stored.models.length ? `${sorry} (${state.error})` : sorry);
        return;
      }
      await tell(`${await doing} ${seconds} s`);
    }
  };
  /** `want`: "base" for the values; for the style above them "ideas" to choose from, the one chosen, or nothing. */
  const wish = async (want) => {
    if (!$("[name=wish]").value.trim()) { $("[name=wish]").focus(); return tell(t`First describe the website.`); }
    const buttons = box.querySelectorAll(".-suggest, .-style, .-think, .-idea"), text = $("[name=wish]").value.trim();
    if (!text || buttons[0].disabled) return;
    for (const button of buttons) button.disabled = true;
    await tell(t`One moment …`);
    try {
      let old = {};
      if (/\p{L}\.[a-z]{2,}/u.test(text)) { // maybe an address, the server knows
        old = await node.api.post({ do: "visit", wish: text }) ?? {};
        if (bar !== box) return; // closed meanwhile
        if (old.failed) return tell(t`This website can't be read. Describe it in your own words.`);
        if (old.logo && $(".-drop img").hidden) await wearLogo(old.logo).catch(() => {}); // no picture the browser knows
      }
      const visitor = await publicPage();
      const order = { html: skeleton(visitor?.page ?? page, shown.innerHTML), texts: words(visitor?.page ?? page), now: { ...now.brand, ...now.design }, own: now.own,
        current: now.source, wish: text, about: old.about, model: $("[name=model]")?.value };
      if (want === "ideas") {
        const found = await job({ do: "ideas", ...order }, t`Collecting ideas …`);
        if (!found) return;
        $(".-ideas").replaceChildren(...found.ideas.map(({ means, title, text }) => {
          const el = Object.assign(document.createElement("button"), { type: "button", className: "-idea -tile u2-unstyle" });
          el.dataset.idea = [means, title, text].join(" | ");
          el.append(...[["b", title], ["small", means], ["span", text]].map(([tag, textContent]) => Object.assign(document.createElement(tag), { textContent })));
          return el;
        }));
        return tell(t`Choose an idea, it becomes the design.`);
      }
      const test = async (css) => visitor ? check(visitor.html, css ?? now.source, dress, shown.innerHTML).catch((e) => (console.error(e), [])) : [];
      const report = ({ model, seconds, idea }, problems) => tell(stored.models.length ? `${model}, ${seconds} s. ${idea}${problems.length ? ` (${problems.length} ⚠)` : ""}` : t`The design has changed.`);
      if (want === "base") {
        const drawn = await job({ do: "base", ...order }, t`Designing …`);
        if (!drawn) return;
        const free = (values) => Object.fromEntries(Object.entries(values).filter(([key]) => !now.own.includes(key)));
        const form = free(drawn.form), colors = free(drawn.colors);
        await Promise.all(Object.keys(FONTS).map((role) => form[role]).filter(Boolean).map((font) => load(font, fonts[font])));
        if (bar !== box) return;
        now.design = { ...now.design, ...form, ink: now.design.ink };
        change({ design: ground(colors.backgroundColor), brand: { ...now.brand, ...colors }, touched: [...new Set([...now.touched, ...Object.keys(colors)])] });
        const problems = await test(now.css);
        if (problems.length) console.info("[studio]", problems);
        return report(drawn, problems);
      }
      const drawn = await job({ do: "style", ...order, idea: want }, t`Designing …`);
      if (!drawn) return;
      change({ css: drawn.css, source: drawn.source });
      let problems = await test(now.css);
      if (problems.length) { // once more with what was measured, kept if it got better
        console.info("[studio]", problems);
        const better = await job({ do: "mend", ...order, now: undefined, current: now.source, problems }, t`Correcting …`);
        if (bar !== box) return;
        const left = better && await test(better.css);
        if (bar !== box) return;
        drawn.seconds += better?.seconds ?? 0;
        if (left?.length < problems.length) {
          console.info("[studio] left", problems = left);
          change({ css: better.css, source: better.source });
        }
      }
      await report(drawn, problems);
    } catch (e) {
      tell();
      throw e;
    } finally { for (const button of buttons) button.disabled = false; }
  };

  // ── Fonts: the chosen one and whatever of the list comes into view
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
    const wanted = $("[name=find]").value.trim().toLowerCase(), kind = $("[name=kind]").value;
    for (const label of list.children) {
      const font = label.firstChild.value;
      label.hidden = font ? (wanted ? !font.toLowerCase().includes(wanted) : !fonts[font].includes(kind)) || role === "text" && !/^[rsm]/.test(fonts[font]) : !!wanted;
    }
  };
  popover.addEventListener("beforetoggle", async (e) => {
    if (e.newState !== "open") return;
    if (!list.children.length) for (const font of ["", ...Object.keys(fonts)]) {
      const label = document.createElement("label"), name = Object.assign(document.createElement("span"), { textContent: font || "–" });
      label.append(Object.assign(document.createElement("input"), { type: "radio", name: "font", value: font }), name);
      list.append(label);
      seen.observe(label);
    }
    for (const input of list.querySelectorAll("input")) input.checked = input.value === now.design[role];
    $("[name=find]").value = "";
    find();
    $("#studio-fonts h2").textContent = await FONT_NAMES[role];
    list.querySelector(":checked")?.parentElement.scrollIntoView({ block: "center" });
  });

  // ── What the bar does
  const mine = (...keys) => { now.own = [...new Set([...now.own, ...keys])]; };
  const closing = new AbortController(), { signal } = closing;
  const on = (type, fn) => box.addEventListener(type, fn, { signal });
  on("input", ({ target }) => { // dragging shows at once, a step is only where it ends
    const { name, value } = target;
    if (name === "find") return find();
    if (name in COLORS) {
      now.brand = { ...now.brand, [name]: value };
      now.touched = [...new Set([...now.touched, name])];
      if (name === "backgroundColor") now.design = ground(value);
    } else if (target.type === "range") now.design[name] = Number(value);
    else return;
    mine(name);
    paint();
  });
  on("change", async ({ target }) => {
    const { name, value } = target;
    if (name === "logo" && target.type === "file") return choose(target.files[0]);
    if (name === "kind") { $("[name=find]").value = ""; return find(); }
    if (name in COLORS) { if (name === "primaryColor" && $(".-drop img").hidden) await offer(value); paint(); return done(); } // with a logo, its suggestions stay
    if (name === "font") {
      if (value) await load(value, fonts[value]);
      mine(role);
      return change({ design: { ...now.design, [role]: value } });
    }
    if (!(name in OPTIONS)) return;
    if (!isChoice(name)) return done();
    mine(name);
    const next = { ...now.design, [name]: target.type === "checkbox" ? target.checked ? "yes" : "no" : value };
    const paper = name === "scheme" && value !== "dark" && isNight(now.brand.backgroundColor); // a light page needs light paper
    change({ design: next, ...(paper && { brand: { ...now.brand, backgroundColor: "#ffffff" }, touched: [...new Set([...now.touched, "backgroundColor"])] }) });
  });
  on("click", async ({ target }) => {
    const at = (sel) => target.closest(sel);
    role = at("[data-font]")?.dataset.font ?? role; // before the list opens
    if (at("[data-view]")) return showSample(at("[data-view]").dataset.view === "sample");
    if (at(".-suggest")) return wish("base");
    if (at(".-style")) return wish();
    if (at(".-plain")) return change({ css: "", source: "" });
    if (at(".-think")) return wish("ideas");
    const idea = at(".-idea"), file = at("[data-key]");
    if (idea) {
      for (const el of box.querySelectorAll(".-idea")) el.ariaPressed = el === idea;
      return wish(idea.dataset.idea);
    }
    if (at("[data-palette], [data-seed]")) mine(...Object.keys(COLORS));
    if (at("[data-palette]")) return wear(offered[at("[data-palette]").dataset.palette]);
    if (at("[data-seed]")) { await offer(at("[data-seed]").dataset.seed); return wear(offered.clear); }
    if (at(".-remove")) { now.design.ink = "any"; return change({ logo: null }); }
    if (at(".-preview, .-previous")) {
      const result = await node.api.post({ do: "preview", css: at(".-previous") ? stored.sheet.previous : $("[name=css]").value });
      if (box === bar) change({ css: result.css, source: result.source });
      return;
    }
    if (at(".-undo")) {
      if (!past.length) return;
      last = past.pop();
      Object.assign(now, structuredClone(last));
      $(".-undo").hidden = !past.length;
      paint(); putLogo(); putCss();
      return;
    }
    if (file) { // created before the editor asks for it
      const tab = window.open("about:blank", "_blank");
      return node.api.post({ do: "open", key: file.dataset.key }).then(() => tab && (tab.location.href = file.dataset.url), () => tab?.close());
    }
    if (at(".-cancel")) {
      Object.assign(now, { design: { ...stored.design }, own: [], touched: [], logo: undefined, css: undefined });
      dress(document); putLogo(); putCss();
      close();
    }
  });
  box.addEventListener("toggle", ({ target }) => { // what a group is about comes into view
    const { group } = target.dataset;
    if (!group || !target.open || !shown.isConnected) return;
    const part = group === "footer" ? page.querySelector("footer") : shown.querySelector(`[data-for="${group}"]`) ?? page;
    part.scrollIntoView({ behavior: "smooth", block: group === "footer" ? "end" : "start" });
  }, { signal, capture: true }); // it does not bubble
  on("keydown", (e) => {
    if (e.target.name !== "wish" || e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    e.preventDefault();
    return wish("base");
  });
  on("dragover", (e) => e.preventDefault());
  on("drop", (e) => { e.preventDefault(); return choose(e.dataTransfer.files[0]); });
  on("submit", async (e) => {
    e.preventDefault();
    const button = $("[type=submit]"), css = $("[name=css]")?.value, changed = stored.sheet && css !== stored.sheet.current;
    button.disabled = true;
    try {
      const result = await node.api.post({
        do: "save", design: now.design, brand: Object.fromEntries(now.touched.map((key) => [key, now.brand[key]])),
        ...(changed && { css, before: stored.sheet.current }), ...(now.logo !== undefined && { logo: now.logo }),
      });
      if (!result?.done) return;
      close();
      location.reload();
    } finally { button.disabled = false; }
  });

  // ── Beside the page, not over it
  const close = () => {
    closing.abort();
    seen.disconnect();
    showSample(false);
    bar.remove();
    bar = undefined;
    root.style.removeProperty("margin");
    box.dispatchEvent(new Event("close"));
  };
  await styled;
  ui.append(bar);
  bar.showPopover();
  const fit = () => { root.style.margin = innerWidth > 800 ? `0 0 0 ${box.offsetWidth}px` : `0 0 ${box.offsetHeight}px`; }; // on a phone below it
  fit();
  addEventListener("resize", fit, { signal });
  const colors = stored.logo ? await pixels(stored.logo).then(dominant).catch(() => []) : [];
  await offer(...colors.length ? colors : [now.brand.primaryColor, stored.brand.accentColor ? now.brand.accentColor : undefined]);
  putLogo();
  paint();
  showSample(true);
  await tell();
  ($("[name=wish]") ?? $("[name=logo]")).focus({ preventScroll: true });
}

function markup(stored) {
  const field = (key) => {
    if (!isChoice(key)) {
      const [least, most, , unit] = OPTIONS[key];
      return html.async`<label class="-range -${key}"><span>${LABELS[key]}</span><input type=range name="${key}" min=${least} max=${most} step=${key === "weight" ? 25 : unit === "px" ? 1 : .01}><output></output></label>`;
    }
    if (OPTIONS[key].includes("yes")) return html.async`<label class="-check -${key}"><input type=checkbox name="${key}"><span>${LABELS[key]}</span></label>`;
    return html.async`<fieldset class="-choice -${key}"><legend>${LABELS[key]}</legend><div>${OPTIONS[key].map((value) =>
      html.async`<label><input type=radio name="${key}" value="${value}"><span>${VALUES[value]}</span></label>`)}</div></fieldset>`;
  };
  const own = {
    colors: html.async`<div class=-seeds>${HUES.map((hue) => html`<button type=button class="-dot u2-unstyle" data-seed="${hue}" style="background:${hue}" aria-label="${hue}"></button>`)}</div>
      <div class=-palettes></div>
      <div class=-colors>${Object.keys(COLORS).map((key) => html.async`<label><input type=color name="${key}"><span>${COLOR_NAMES[key]}</span></label>`)}</div>`,
    type: html.async`<div class=-own>${Object.keys(FONT_NAMES).map((role) =>
      html.async`<button type=button class="-tile u2-unstyle" popovertarget=studio-fonts data-font="${role}"><span>${FONT_NAMES[role]}</span><b></b></button>`)}</div>`,
  };
  return html.async`
    <header class=-head><h2>${t`Base layout`}</h2><button type=button class="-undo u2-unstyle" hidden>${t`Undo`}</button></header>
    <div class=-body>
      <section class=-start>
        ${stored.ai && stored.sheet ? html.async`
        <div class=-wish>
          <textarea name=wish rows=2 maxlength=1000 aria-label="${t`Describe your website`}" placeholder="${t`Describe the site or give its old address.`}"></textarea>
          <button type=button class=-suggest title="${t`Suggest base values`}" aria-label="${t`Suggest base values`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
        </div>
        ${stored.models.length ? html.async`<select name=model aria-label="${t`Model`}">${stored.models.map((name) => html`<option>${name}`)}</select>` : ""}
` : ""}
        <div class=-logo>
          <label class="-drop -tile"><input type=file name=logo accept="image/*"><img alt="" hidden><span>${t`Choose logo`}</span></label>
          <button type=button class="-remove u2-unstyle" title="${t`Remove logo`}" aria-label="${t`Remove logo`}"><svg viewBox="0 0 24 24" aria-hidden=true><path d="m7 7 10 10M17 7 7 17" /></svg></button>
        </div>
        <p class="-note -said" role=status></p>
      </section>
      <div class=-view><button type=button class="-tile u2-unstyle" data-view=sample>${t`Sample page`}</button><button type=button class="-tile u2-unstyle" data-view=page>${t`Your page`}</button></div>
      ${Object.entries(LAYERS).map(([layer, groups]) => html.async`<h3 class=-layer>${LAYER_NAMES[layer]}</h3>${groups.map((key) => html.async`<details name=studio data-group="${key}"><summary>${TITLES[key]}</summary>${own[key] ?? ""}${GROUPS[key].map(field)}</details>`)}`)}
      ${stored.sheet ? html.async`<h3 class=-layer>${t`Style`}</h3><details name=studio><summary>${t`Decoration`}</summary>
        <p class=-note>${t`Lies above the base values and can be left out.`}</p>
        ${stored.ai ? html.async`<button type=button class="-style -tile u2-unstyle">${t`Suggest a style`}</button>
        <button type=button class="-think -tile u2-unstyle">${t`Show ideas first`}</button>
        <div class=-ideas></div>` : ""}
        <button type=button class="-plain -tile u2-unstyle">${t`Without style`}</button></details>
        <details name=studio><summary>CSS</summary>
        <textarea name=css aria-label=CSS rows=14 spellcheck=false>${stored.sheet.current}</textarea>
        <button type=button class=-preview>${t`Preview`}</button>
        ${stored.sheet.previous !== undefined ? html.async`<button type=button class=-previous>${t`Previous CSS`}</button>` : ""}</details>` : ""}
      ${stored.files.length ? html.async`<details name=studio><summary>${t`For developers`}</summary>${stored.files.map((f) => html`<button type=button class="-file u2-unstyle" data-key="${f.key}" data-url="${f.url}">${f.key}</button>`)}</details>` : ""}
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
}

/** Header, footer and the sample for a model: what a selector can match. */
function skeleton(page, sample) {
  const copy = page.cloneNode(true);
  copy.querySelector("#content").innerHTML = `<div>${sample}</div>`;
  for (const el of copy.querySelectorAll("script, style, template, link, .qgCMS")) el.remove();
  for (const el of copy.querySelectorAll("svg")) el.replaceChildren();
  for (const el of [copy, ...copy.querySelectorAll("*")]) for (const { name } of [...el.attributes])
    if (!/^(?:id|class|type|disabled|open|popover|aria-current|qcms-(?:mod|name))$/.test(name)) el.removeAttribute(name);
  return copy.outerHTML.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").replace(/> </g, ">\n<");
}
const words = (page) => page.querySelector("#content").textContent.replace(/\s+/g, " ").trim();

const isNight = (color) => toOklch(color)[0] < .5;

/** A color as it was chosen, as #rrggbb: <html> has it, <body> its day or night side. */
function inForce(name) {
  const probe = Object.assign(document.createElement("i"), { hidden: true }), c = canvas(1, 1);
  document.documentElement.append(probe);
  probe.style.color = `var(${name})`;
  c.fillStyle = getComputedStyle(probe).color;
  c.fillRect(0, 0, 1, 1);
  probe.remove();
  return hex(...c.getImageData(0, 0, 1, 1).data.slice(0, 3));
}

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

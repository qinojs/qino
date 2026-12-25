import { confirm } from "@qino/u2/js/dialog/dialog.js";

import { api } from "./api.js";
import { hee } from "./html.js";

const itemJs = import("@qino/item-cdn/item.js");
const itemJsHtmlRenderer = import("@qino/item-cdn/tools/schema/render/html.js").then((mod) => mod.toInput);

const apiPath = (endpoint) => {
  const [ns, name, ...path] = endpoint.replace(/^\/api\//, "").split("/").filter(Boolean);
  return path.length ? api[ns][name](path) : api[ns][name];
};
function apiTarget(base, path) {
  return path.reduce((target, key) => target[key], base);
}

async function renderItems(item, opened) {
  const schema = item.schema ?? {};
  const keys = [...new Set([...Object.keys(schema.properties ?? {}), ...item.keys])]
    .filter((key) => key && key[0] !== "_");
  if (!keys.length) return "";

  const children = keys.map((key) => item.item(key));
  const hasSub = children.some(isObjectItem);
  let html = `<ul${hasSub ? " class=-hasSub" : ""}>`;
  const prefix = `setting-${Math.random().toString(36).slice(2)}`;
  for (const [index, child] of children.entries()) {
    const cs = child.schema ?? {};
    const objectNode = isObjectItem(child);
    const id = JSON.stringify(child.path);
    const eid = hee(id);
    const key = hee(child.key);
    const isOpen = opened.has(id);
    const uid = `${prefix}-${index}`;
    const attrs = cs["x-html"] ?? {};
    const field = objectNode ? uid : attrs.id || uid;
    const description = typeof cs.description === "string" ? hee(cs.description) : "";
    const title = description ? ` title="${description}"` : "";
    const hint = description ? `<span hidden id="${uid}-hint">${description}</span>` : "";
    const toggle = objectNode
      ? `<button type=button class="toggle u2-unstyle" id="${uid}" aria-expanded="${isOpen}"${hint ? ` aria-describedby="${uid}-hint"` : ""}></button>`
      : "<span></span>";
    const htmlAttrs = { ...attrs, id: field };
    if (hint) htmlAttrs["aria-describedby"] = [attrs["aria-describedby"], uid + "-hint"].filter(Boolean).join(" ");
    const input = objectNode
      ? `<input type=hidden name="${eid}">`
      : (await itemJsHtmlRenderer)({ ...cs, "x-html": htmlAttrs }, { value: child.get({ silent: true }), name: id });
    const sub = objectNode && isOpen ? await renderItems(child, opened) : "";
    html += `<li><span class=-row data-path="${eid}">` +
      `<span class=-toggle>${toggle}</span><label class=-name for="${hee(field)}"${title}>${key}</label>${hint}` +
      `<span class=-inp>${input}</span><span class=-rem><button type=button class=u2-unstyle aria-label="Delete ${key}">x</button></span></span>${sub}</li>`;
  }
  return html + "</ul>";
}

function isObjectItem(item) {
  const schema = item.schema ?? {};
  return !!schema.properties || !!schema.additionalProperties || item.isObject;
}

function readInput(el) {
  if (el.type === "checkbox") return el.checked;
  if (el.type === "number") { const n = el.valueAsNumber; return isNaN(n) ? el.value : n; }
  return el.value;
}

class SettingsEditorElement extends HTMLElement {
  #opened = new Set();
  #loadedSource = null;
  #source = null;
  #item = null;

  static observedAttributes = ["source"];

  constructor() {
    super();
    let timer;
    this.addEventListener("change", ({ target }) => {
      clearTimeout(timer);
      this.#saveInput(target);
    });
    this.addEventListener("input", ({ target }) => {
      clearTimeout(timer);
      timer = setTimeout(() => this.#saveInput(target), 400);
    });
    this.addEventListener("click", (event) => this.#click(event));
  }

  connectedCallback() {
    this.#load();
  }

  attributeChangedCallback(_name, oldValue, newValue) {
    if (oldValue !== newValue && this.isConnected) this.#load();
  }

  async #load() {
    const raw = this.getAttribute("source") ?? "";
    if (!raw || raw === this.#loadedSource) return;
    try {
      this.#source = apiPath(raw);
      this.#loadedSource = raw;
      this.innerHTML = "<em>Loading settings…</em>";
      const [data, schema] = await Promise.all([this.#source.get(), this.#source.get({ schema: true })]);
      if (raw !== this.#loadedSource) return; // the source changed meanwhile
      this.#item = (await itemJs).item(data ?? {});
      this.#item.setSchema(schema ?? {});
      await this.#render();
    } catch (err) {
      console.error("settings-editor load failed", err);
      this.textContent = "Settings could not be loaded.";
    }
  }

  async #render() {
    ensureSettingsEditorCss(this.getRootNode());
    const html = await renderItems(this.#item, this.#opened);
    this.innerHTML = `<div class=qgSettingsEditor>${html || "<em>No settings available.</em>"}</div>`;
  }

  async #saveInput(el) {
    if (!this.#source || !el?.name || el.type === "hidden") return;
    let path;
    try { path = JSON.parse(el.name); }
    catch { return; }
    try {
      const value = readInput(el);
      await apiTarget(this.#source, path).put({ value });
      this.#item.sub(path).set(value, { local: true });
    } catch (err) {
      console.error("settings-editor save failed", err);
    }
  }

  async #click(event) {
    const button = event.target.closest(".toggle, .-rem > button");
    const row = button?.closest(".-row");
    const id = row?.dataset.path;
    if (!id) return;
    if (button.matches(".toggle")) {
      const expand = !this.#opened.has(id);
      button.setAttribute("aria-expanded", expand);
      if (expand) {
        this.#opened.add(id);
        const sub = await renderItems(this.#item.sub(JSON.parse(id)), this.#opened);
        if (this.#opened.has(id) && !row.nextElementSibling) row.insertAdjacentHTML("afterend", sub);
      } else {
        this.#opened.delete(id);
        row.nextElementSibling?.remove();
      }
      return;
    }
    if (!await confirm("Really delete this setting?")) return;
    const path = JSON.parse(id);
    try {
      await apiTarget(this.#source, path).delete({});
      await this.#item.has(path)?.remove({ local: true });
      const li = row.closest("li");
      const next = li.nextElementSibling ?? li.previousElementSibling ?? li.parentElement.closest("li");
      if (li.matches(":focus-within")) next?.querySelector("button, input:not([type=hidden]), select, textarea")?.focus();
      li.remove();
    } catch (err) {
      console.error("settings-editor delete failed", err);
    }
  }
}

customElements.define("settings-editor", SettingsEditorElement);

function ensureSettingsEditorCss(root = document) {
  root = root.getElementById ? root : document;
  if (root.getElementById("qgSettingsEditorCss")) return;
  const css = `
.qgSettingsEditor {
  > ul {
    max-width:700px; background:#fff;
    &:not(.-hasSub) > li > .-row > .-toggle { display:none; }
  }
  ul { list-style:none; padding:0; margin:0; }
  ul ul { padding-left:20px; }
  .-row {
    border-bottom:1px solid #f4f4f4;
    display:flex;
    align-items:baseline;
    &:hover { background:#f4f4f4; }
    > * { padding:5px; }
    > .-name { flex:1 0 auto; }
    > .-inp { flex:0 1 320px; }
  }
  input:not([type=checkbox]), select, textarea { width:100%; box-sizing:border-box; }
  textarea { height:120px; }
  .-rem { text-align:center; color:transparent; }
  .-toggle > *, .-rem > button {
    all:unset;
    align-content:start;
    display:grid;
    color:transparent;
    width:1.5em;
    height:1.5em;
    background-repeat:no-repeat;
    background-position:50%;
  }
  :is(.-toggle, .-rem):has(> button:focus-visible) { outline:2px solid CanvasText; }
  .-rem > button { background-image:${svgUrl(REM_IMG)}; cursor:pointer; }
  .-toggle { align-self:center; }
  .-toggle > button { background-image:${svgUrl(CLOSE_IMG)}; cursor:pointer; background-size:95%; }
  .-toggle > [aria-expanded=false] { background-image:${svgUrl(OPEN_IMG)}; }
}
`;
  const style = (root.ownerDocument || root).createElement("style");
  style.id = "qgSettingsEditorCss";
  style.textContent = css;
  (root.head || root).append(style);
}

function svgUrl(svg) { return `url(data:image/svg+xml;utf8,${encodeURIComponent(svg)})`; }

const REM_IMG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M19,4H15.5L14.5,3H9.5L8.5,4H5V6H19M6,19A2,2 0 0,0 8,21H16A2,2 0 0,0 18,19V7H6V19Z" /></svg>';

const TOGGLE_IMG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" stroke="#000" stroke-width="4.6">' +
  '<line x1="8" y1="32" x2="56" y2="32"/>';
const CLOSE_IMG = TOGGLE_IMG + "</svg>";
const OPEN_IMG = TOGGLE_IMG + '<line x1="32" y1="8" x2="32" y2="56"/></svg>';

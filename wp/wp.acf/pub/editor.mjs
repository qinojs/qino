import { button, control, el, flex, grid, moveButtons } from "./controls.mjs";
import { contextFor, matches } from "./rules.mjs";

const TYPES = { textarea: "textarea", wysiwyg: "textarea", number: "number", range: "range", email: "email", url: "url",
  password: "password", true_false: "checkbox", date_picker: "date", date_time_picker: "datetime-local",
  time_picker: "time", color_picker: "color", oembed: "url" };

function picker(type, label, data, name, multiple, taxonomy) {
  const files = ["gallery", "image", "file"].includes(type);
  const chosen = () => [data[name]].flat().filter(Boolean).map(String);
  const selected = el("div", { className: "u2-flex" });
  const search = el("input", { type: "search", placeholder: files ? "Search media" : "Search" });
  const results = el("div", { className: "u2-stack" });
  const field = el("fieldset", {}, el("legend", {}, label), selected, search, results);
  const titles = new Map();
  const config = JSON.parse(document.getElementById("qino-data")?.textContent || "{}");
  const root = config.qino?.appUrl ?? "/";
  const set = ids => {
    data[name] = multiple ? ids : ids[0] ?? "";
    draw();
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  function draw() {
    selected.replaceChildren(...chosen().map((id, i, ids) => {
      const preview = files && type !== "file" && /^\d+$/.test(id) ? el("img", { src: root + "dbFile/" + id + "/w-120/", width: 90, alt: titles.get(id) ?? id }) : null;
      const controls = moveButtons(ids, i, () => set(ids), null);
      if (!multiple) controls.children[0].hidden = controls.children[1].hidden = true;
      return el("div", {}, preview, el("div", {}, titles.get(id) ?? "#" + id), controls);
    }));
  }
  let revision = 0;
  async function find() {
    const query = search.value;
    const request = ++revision;
    try {
      const { api } = await import("@qino/pub/api.js");
      const rows = type === "user"
        ? (await api["cms.frontend.search"].search.get({ pid: config.wpAcf.pageId, search: query })).users.map(user => ({ value: user.id, text: user.title }))
        : type === "taxonomy"
        ? (await api["wp.taxonomy"].terms.get(taxonomy ? { taxonomy } : {})).filter(t => t.name.toLowerCase().includes(query.toLowerCase())).map(t => ({ value: t.id, text: t.name }))
        : await api.cms[files ? "files" : "nodes"].get({ q: query });
      if (request !== revision) return;
      results.replaceChildren(...rows.filter(r => !chosen().includes(String(r.value))).map(row => {
        const id = String(row.value);
        titles.set(id, row.text);
        return button(row.text, () => {
          set(multiple ? [...chosen(), id] : [id]);
          search.value = "";
          results.replaceChildren();
        });
      }));
      draw();
    } catch (error) { results.textContent = error.message; }
  }
  let timer;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(find, 250); };
  search.onfocus = find;
  draw();
  return field;
}

function input(f, data, redraw, children, pages) {
  const { type, name } = f;
  const label = f.label + (Number(f.required) ? " *" : "");
  const required = !!Number(f.required);
  const value = data[name];
  if (type === "message") return el("p", {}, f.message);
  if (type === "clone") {
    const content = children(f.sub_fields, data);
    if (f.display !== "group") return content;
    if (f.layout === "table") content.className = "u2-grid";
    return el("fieldset", {}, el("legend", {}, label), content);
  }
  if (type === "group") return el("fieldset", {}, el("legend", {}, label), children(f.sub_fields, data[name] ||= {}));
  if (["file", "image", "gallery", "relationship", "post_object", "page_link", "taxonomy"].includes(type) ||
    type === "user" && JSON.parse(document.getElementById("qino-data")?.textContent || "{}").wpAcf?.users) {
    const multiple = !!+f.multiple || ["gallery", "relationship"].includes(type) || ["checkbox", "multi_select"].includes(f.field_type);
    return picker(type, label, data, name, multiple, f.taxonomy);
  }
  if (type === "icon_picker") {
    const tabs = f.tabs?.length ? f.tabs : ["dashicons", "media_library", "url"];
    const icon = data[name] ||= { type: tabs[0], value: "" };
    const source = control("Source", icon, "type", tabs);
    source.onchange = () => { icon.value = ""; redraw(); };
    return el("fieldset", {}, el("legend", {}, label), source, icon.type === "media_library"
      ? picker("image", label, icon, "value", false)
      : control(icon.type === "url" ? "URL" : "Dashicon", icon, "value", icon.type === "url" ? "url" : "text", { required }));
  }
  if (type === "wysiwyg") {
    const field = control(label, data, name, "textarea", { required });
    field.append(el("u2-rte", {}, field.lastChild));
    return field;
  }
  if (["repeater", "flexible_content"].includes(type)) {
    const rows = Array.isArray(value) ? value : (data[name] = []);
    const layouts = Object.values(f.layouts ?? {});
    const list = el("fieldset", {}, el("legend", {}, label + " (" + rows.length + ")"));
    const full = Number(f.max) > 0 && rows.length >= +f.max;
    const table = type === "repeater" && (f.layout || "table") === "table" && f.sub_fields?.length && f.sub_fields.every(sub => sub.name);
    const size = pages && type === "repeater" && +f.pagination ? Math.max(1, Math.floor(+f.rows_per_page || 20)) : 0;
    const last = size ? Math.max(0, Math.ceil(rows.length / size) - 1) : 0;
    const page = Math.min(last, pages?.get(rows) ?? 0);
    const start = size * page;
    const show = index => {
      if (size) pages.set(rows, Math.floor(index / size));
      redraw();
    };
    const collapsed = f.sub_fields?.find(sub => sub.key === f.collapsed);
    const counts = layouts.length ? Object.groupBy(rows, row => row.acf_fc_layout) : {};
    const count = layout => counts[layout.name]?.length ?? 0;
    const canAdd = layout => !full && (!layout || !(+layout.max > 0) || count(layout) < +layout.max);
    const body = el("tbody");
    if (table) list.append(el("div", { style: "overflow:auto" }, el("table", { className: "u2-table" },
      el("thead", {}, el("tr", {}, ...["#", ...f.sub_fields.map(sub => sub.label + (sub.required ? " *" : "")), ""].map(title => el("th", {}, title)))), body)));
    for (let i = start; i < (size ? Math.min(rows.length, start + size) : rows.length); i++) {
      const row = rows[i];
      const layout = layouts.find(l => l.name === row.acf_fc_layout);
      const fields = layout?.sub_fields ?? f.sub_fields;
      const controls = moveButtons(rows, i, show, canAdd(layout) ? structuredClone : null);
      controls.lastChild.disabled = rows.length <= +f.min || !!layout && count(layout) <= +layout.min;
      const content = children(fields, row);
      if (table) {
        const cells = [...content.children].map(box => {
          const label = box.querySelector("label");
          if (label?.lastChild instanceof HTMLElement && label.firstChild?.nodeType === Node.TEXT_NODE) {
            label.lastChild.setAttribute("aria-label", label.firstChild.textContent);
            label.firstChild.remove();
          }
          return el("td", {}, box);
        });
        body.append(el("tr", {}, el("td", {}, String(i + 1)), ...cells, el("td", {}, controls)));
      } else {
        const summary = el("summary");
        const label = () => summary.textContent = (i + 1) + ". " + (layout?.label || collapsed && row[collapsed.name] || f.label);
        label();
        if (collapsed) content.addEventListener("input", label);
        list.append(el("details", { open: true }, summary, content, controls));
      }
    }
    const add = row => { rows.push(row); show(rows.length - 1); };
    if (type === "flexible_content") {
      list.append(flex(...layouts.map(l => button("+ " + l.label, () => add({ acf_fc_layout: l.name }), !canAdd(l)))));
    } else list.append(button(f.button_label || "Add Row", () => add({}), full));
    if (last) list.append(flex(
      button("Previous", () => show(start - size), !page),
      el("span", {}, "Page " + (page + 1) + " of " + (last + 1)),
      button("Next", () => show(start + size), page === last),
    ));
    return list;
  }
  if (type === "link" || type === "google_map") {
    const obj = data[name] ||= {};
    return el("fieldset", {}, el("legend", {}, label), type === "link"
      ? grid(control("URL", obj, "url", "text", { required }), control("Link Text", obj, "title"), control("Target", obj, "target", ["", "_blank"]))
      : grid(control("Address", obj, "address"), control("Latitude", obj, "lat", "number", { step: "any" }),
        control("Longitude", obj, "lng", "number", { step: "any" })));
  }
  if (["checkbox", "radio", "button_group"].includes(type)) {
    const multi = type === "checkbox";
    const selected = [value].flat().map(String);
    const id = crypto.randomUUID();
    const box = el("fieldset", {}, el("legend", {}, label));
    for (const [key, text] of Object.entries(f.choices ?? {})) {
      const choice = el("input", { type: multi ? "checkbox" : "radio", value: key, name: id, checked: selected.includes(key) });
      choice.oninput = () => data[name] = multi ? Array.from(box.querySelectorAll(":checked"), c => c.value) : key;
      box.append(el("label", {}, choice, text));
    }
    return box;
  }
  if (type === "select") return control(label, data, name, f.allow_null ? { "": "—", ...f.choices } : f.choices ?? {}, { multiple: !!+f.multiple, required });
  if (type === "user" && (Array.isArray(value) || +f.multiple)) {
    const list = control(label + " · IDs", { ids: [value].flat().filter(Boolean).join(", ") }, "ids", "text", { required });
    list.oninput = e => data[name] = e.target.value.split(/[,\s]+/).filter(Boolean);
    return list;
  }
  const props = { required, placeholder: f.placeholder ?? "" };
  for (const attr of ["min", "max", "step", "rows"]) if (String(f[attr] ?? "")) props[attr] = f[attr];
  if (+f.maxlength > 0) props.maxLength = +f.maxlength;
  if (type === "date_picker" || type === "date_time_picker") {
    const date = String(value ?? "").replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3").replace(" ", "T");
    const field = control(label, { date }, "date", TYPES[type], { ...props, step: 1 });
    field.oninput = e => data[name] = type === "date_picker" ? e.target.value.replaceAll("-", "") : e.target.value.replace("T", " ").replace(/( \d\d:\d\d)$/, "$1:00");
    return field;
  }
  if (typeof value === "object" && value) {
    const field = control(label, { json: JSON.stringify(value, null, 2) }, "json", "textarea");
    field.oninput = ({ target }) => {
      try { data[name] = JSON.parse(target.value); target.setCustomValidity(""); }
      catch { target.setCustomValidity("Invalid JSON"); }
    };
    return field;
  }
  return control(label, data, name, TYPES[type] ?? "text", props);
}

export class AcfFields extends HTMLElement {
  connectedCallback() {
    if (this.childElementCount) return;
    const group = JSON.parse(this.dataset.group);
    const values = this.values = JSON.parse(this.dataset.values || "{}");
    const hidden = el("input", { type: "hidden", name: "acf" });
    const checks = [];
    const pages = new WeakMap();
    const update = () => {
      for (const check of checks) check();
      hidden.value = JSON.stringify(values);
    };
    const draw = () => {
      checks.length = 0;
      this.replaceChildren(hidden, render(group.fields, values));
      update();
    };
    const render = (fields, data, parent = {}) => {
      const root = el("div", { className: "u2-stack" });
      let container = root;
      let tabs;
      const context = contextFor(fields, data, parent);
      checks.push(() => Object.assign(context, contextFor(fields, data, parent)));
      for (const f of fields) {
        if (["tab", "accordion"].includes(f.type)) {
          if (f.type === "tab") {
            if (!tabs || +f.endpoint) {
              tabs = el("u2-tabs");
              root.append(tabs);
            }
            container = el("article", { className: "u2-stack" });
            tabs.append(el("h4", {}, f.label), container);
          } else {
            tabs = null;
            container = +f.endpoint ? root : el("details", { open: !!+f.open }, el("summary", {}, f.label));
            if (container !== root) root.append(container);
          }
          continue;
        }
        if (!f.name && !["message", "clone"].includes(f.type)) continue;
        if (f.type !== "clone" && !Object.hasOwn(data, f.name) && f.name) {
          const fallback = f.type === "true_false" ? 0 : f.type === "select" && !+f.allow_null && !+f.multiple ? Object.keys(f.choices ?? {})[0] : "";
          Object.defineProperty(data, f.name, { value: structuredClone(f.default_value ?? fallback), enumerable: true, writable: true, configurable: true });
        }
        const box = el("fieldset", { style: "min-inline-size:0" },
          input(f, data, draw, (sub, obj) => render(sub ?? [], obj, context), data === values ? pages : null), f.instructions && el("small", {}, f.instructions));
        checks.push(() => {
          box.disabled = box.hidden = !matches(f.conditional_logic, context);
          box.className = box.hidden ? "" : "u2-unstyle";
        });
        container.append(box);
      }
      return root;
    };
    this.addEventListener("input", update);
    draw();
  }
}

customElements.define("wp-acf-fields", AcfFields);

import { button, control, el, flex, grid, moveButtons, sortable } from "./controls.mjs";
import { contextFor, matches, taxonomySlug } from "./rules.mjs";

const TYPES = { textarea: "textarea", wysiwyg: "textarea", number: "number", range: "range", email: "email", url: "url",
  password: "password", date_picker: "date", date_time_picker: "datetime-local",
  time_picker: "time", color_picker: "color", oembed: "url" };

function picker(f, label, data, multiple, userSearch) {
  const { type, name, max } = f;
  const relationship = type === "relationship";
  const files = ["gallery", "image", "file"].includes(type);
  const images = files && type !== "file";
  const extensions = String(f.mime_types ?? "").toLowerCase().split(",").map(ext => ext.trim().replace(/^\./, "")).filter(Boolean);
  const chosen = () => [data[name]].flat().filter(Boolean).map(String);
  const selected = el("div", { className: relationship ? "u2-stack" : "u2-flex" });
  const search = el("input", { type: "search", placeholder: files ? "Search media" : "Search" });
  const results = el("div", { className: images ? "u2-grid" : "u2-stack" });
  if (images) results.style.gridTemplateColumns = "repeat(auto-fill,minmax(min(8rem,100%),1fr))";
  const count = el("small");
  const field = el("fieldset", {}, el("legend", {}, label));
  if (relationship) field.append(grid(el("div", { className: "u2-stack" }, search, results),
    el("div", { className: "u2-stack" }, count, selected)));
  else field.append(selected, search, results);
  const titles = new Map();
  const config = JSON.parse(document.getElementById("qino-data")?.textContent || "{}");
  const root = config.qino?.appUrl ?? "/";
  const thumbnail = (id, alt) => el("img", { loading: "lazy", src: root + "dbFile/" + id + "/w-120/", width: 90, alt });
  const set = ids => {
    data[name] = multiple ? ids : ids[0] ?? "";
    draw();
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  function draw() {
    const ids = chosen();
    const full = Number(max) > 0 && ids.length >= Number(max);
    count.textContent = "Selected · " + ids.length + (Number(max) > 0 ? " / " + max : "");
    for (const choice of results.querySelectorAll("button")) choice.disabled = full || ids.includes(choice.value);
    const sort = sortable(ids, () => set(ids));
    selected.replaceChildren(...ids.map((id, i) => {
      const preview = images && /^\d+$/.test(id) ? thumbnail(id, titles.get(id) ?? id) : null;
      const controls = moveButtons(ids, i, () => set(ids), null);
      if (!multiple) controls.children[0].hidden = controls.children[1].hidden = true;
      const title = el("div", {}, titles.get(id) ?? "#" + id);
      if (!titles.has(id) && ["relationship", "post_object", "page_link"].includes(type) && /^[1-9]\d*$/.test(id)) {
        import("./links.mjs");
        const page = el("wp-acf-page", {}, title.textContent);
        page.dataset.id = id;
        title.replaceChildren(page);
      }
      const row = el("div", {}, preview, title, controls);
      if (multiple) {
        const handle = preview ?? title;
        handle.title = "Drag to reorder";
        sort(handle, i, row);
      }
      return row;
    }));
  }
  let revision = 0;
  async function find() {
    const query = search.value;
    const request = ++revision;
    try {
      const { api } = await import("@qino/pub/api.js");
      let rows;
      if (type === "user") {
        const users = await api["cms.frontend.search"].search.get({ pid: userSearch, search: query });
        rows = users.users.map(user => ({ value: user.id, text: user.title }));
        for (const row of rows) titles.set(String(row.value), row.text);
      } else if (files && (config.wpAcf?.media || field.closest("[data-media-library]"))) {
        const media = await api["wp.media"].files.get({ q: query, type: images ? "image/" : undefined });
        rows = media.filter(file => +file.size && (+file.access || file.access == null && +file.uses)).map(file => ({ value: file.id, text: file.title || file.name, name: file.name }));
      } else rows = await api.cms[files ? "files" : "nodes"].get({ q: query });
      if (files && extensions.length) rows = rows.filter(row => extensions.includes((row.name || row.text).split(".").pop().toLowerCase()));
      if (request !== revision) return;
      results.replaceChildren(...rows.filter(r => multiple || !chosen().includes(String(r.value))).map(row => {
        const id = String(row.value);
        titles.set(id, row.text);
        const choice = button(row.text, () => {
          const ids = multiple ? chosen() : [];
          if (type === "gallery" && f.insert === "prepend") ids.unshift(id);
          else ids.push(id);
          set(ids);
          if (multiple) return;
          search.value = "";
          results.replaceChildren();
        });
        if (images) {
          choice.className = "u2-unstyle";
          choice.prepend(thumbnail(id, ""));
        }
        choice.value = id;
        return choice;
      }));
      if (!results.childElementCount) results.textContent = "No results found";
      draw();
    } catch (error) { if (request === revision) results.textContent = error.message; }
  }
  let timer;
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(find, 250); };
  search.onfocus = find;
  draw();
  return field;
}

function choices(f, label, data) {
  const multi = f.type === "checkbox";
  const selected = [data[f.name]].flat().map(String).filter(Boolean);
  const id = crypto.randomUUID();
  const list = el("div", { className: f.layout === "horizontal" ? "u2-flex" : "u2-stack" });
  const box = el("fieldset", {}, el("legend", {}, label), list);
  const inputs = [];
  const toggle = multi && +f.toggle ? el("input", { type: "checkbox" }) : null;
  function sync() {
    const values = inputs.filter(input => input.checked).map(input => input.value).filter(Boolean);
    data[f.name] = multi ? [...new Set(values)] : values[0] ?? "";
    updateToggle();
  }
  function add(key, text) {
    const choice = el("input", { type: multi ? "checkbox" : "radio", value: key, name: id, checked: selected.includes(key) });
    inputs.push(choice);
    choice.oninput = sync;
    list.append(el("label", {}, choice, text));
    return choice;
  }
  if (toggle) {
    list.append(el("label", {}, toggle, "Toggle All"));
    toggle.oninput = () => {
      for (const input of inputs) input.checked = toggle.checked;
      sync();
    };
  }
  for (const [key, text] of Object.entries(f.choices ?? {})) add(key, text);
  const custom = selected.filter(key => !Object.hasOwn(f.choices ?? {}, key));
  function other(key) {
    const entry = el("input", { type: "text", ariaLabel: "Other", placeholder: "Other", value: key });
    const choice = add(key, "Other");
    const row = list.lastChild;
    list.append(flex(row, entry));
    entry.oninput = () => {
      choice.value = entry.value;
      choice.checked = !!entry.value;
      sync();
    };
  }
  if (multi && +f.allow_custom) {
    custom.forEach(other);
    box.append(button("+ Add choice", () => {
      other("");
      updateToggle();
      list.lastChild.querySelector("input[type=text]").focus();
    }));
  } else if (f.type === "radio" && +f.other_choice) other(custom[0] ?? "");
  if (!multi && +f.allow_null) box.append(button("Clear", () => {
    for (const input of inputs) input.checked = false;
    sync();
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }));
  function updateToggle() {
    if (!toggle) return;
    toggle.checked = !!inputs.length && inputs.every(input => input.checked);
    toggle.indeterminate = !toggle.checked && inputs.some(input => input.checked);
  }
  updateToggle();
  return box;
}

function rowLabel(field, row) {
  if (!field || field.type === "password") return "";
  const value = row[field.name];
  if (value == null || value === "") return "";
  if (typeof value === "object") return value.title || value.address || "";
  return field.choices?.[value] ?? String(value);
}

function collapseRow(tr, row, cells, field, closed) {
  const title = el("td", { colSpan: cells.length });
  const toggle = button("", () => expand(closed.has(row)));
  function expand(open) {
    if (open) closed.delete(row);
    else {
      closed.add(row);
      title.textContent = rowLabel(field, row) || field.label;
    }
    title.hidden = open;
    for (const cell of cells) cell.hidden = !open;
    toggle.textContent = open ? "▾" : "▸";
    toggle.ariaExpanded = String(open);
    toggle.title = toggle.ariaLabel = open ? "Collapse row" : "Expand row";
  }
  tr.firstChild.append(toggle);
  tr.firstChild.after(title);
  tr.addEventListener("invalid", () => expand(true), true);
  expand(!closed.has(row));
}

function taxonomyField(f, label, data) {
  const container = el("div", {}, label);
  const type = f.field_type || "checkbox";
  import("./terms.mjs").then(async ({ terms }) => {
    if (!container.isConnected) return;
    const taxonomy = taxonomySlug(f.taxonomy);
    const names = await terms(container, taxonomy);
    function draw() {
      const options = Object.fromEntries(names);
      const multiple = type === "multi_select";
      const field = ["checkbox", "radio"].includes(type)
        ? choices({ ...f, type, choices: options }, label, data)
        : control(label, data, f.name, multiple ? options : { "": "—", ...options }, { multiple, required: !!+f.required });
      if (type === "select" && !+f.allow_null) field.lastChild.options[0].disabled = true;
      container.replaceChildren(field);
      const config = JSON.parse(document.getElementById("qino-data")?.textContent || "{}");
      if (Number(f.save_terms) && config.wpAcf && !config.wpAcf.createTerms) {
        for (const input of field.querySelectorAll("input, select, button")) input.disabled = true;
      }
      if (!Number(f.add_term ?? 1) || !config.wpAcf?.createTerms && !container.closest("wp-acf-fields[data-create-terms]")) return;
      const name = el("input", { type: "text", ariaLabel: "Term name", placeholder: "Term name" });
      const error = el("output");
      const add = button("Create", async () => {
        const text = name.value.trim();
        if (!text) return name.focus();
        add.disabled = true;
        try {
          const { api } = await import("@qino/pub/api.js");
          const { id } = await api["wp.taxonomy"].terms.post({ taxonomy, name: text });
          const key = String(id);
          if (!names.has(key)) names.set(key, text);
          const current = [data[f.name]].flat().filter(Boolean).map(String);
          data[f.name] = multiple || type === "checkbox" ? [...new Set([...current, key])] : key;
          draw();
          container.dispatchEvent(new Event("input", { bubbles: true }));
        } catch (e) { error.textContent = e.message; }
        finally { add.disabled = false; }
      });
      name.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); add.click(); } };
      container.append(el("details", {}, el("summary", {}, "+ Add term"), flex(name, add), error));
    }
    draw();
  }).catch(error => container.append(el("small", {}, error.message)));
  return container;
}

function input(f, data, redraw, children, pages, closed, userSearch) {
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
  if (type === "taxonomy") return taxonomyField(f, label, data);
  if (["file", "image", "gallery", "relationship", "post_object", "page_link"].includes(type) ||
    type === "user" && userSearch) {
    const multiple = !!+f.multiple || ["gallery", "relationship"].includes(type);
    return picker(f, label, data, multiple, userSearch);
  }
  if (type === "icon_picker") {
    const tabs = f.tabs?.length ? f.tabs : ["dashicons", "media_library", "url"];
    const icon = data[name] ||= { type: tabs[0], value: "" };
    const source = control("Source", icon, "type", tabs);
    source.onchange = () => { icon.value = ""; redraw(); };
    return el("fieldset", {}, el("legend", {}, label), source, icon.type === "media_library"
      ? picker({ type: "image", name: "value" }, label, icon, false)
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
    const sort = sortable(rows, show);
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
      if (type === "repeater") {
        const insert = button("+", () => { rows.splice(i, 0, {}); show(i); }, full);
        insert.title = insert.ariaLabel = "Insert row before";
        controls.prepend(insert);
      }
      const content = children(fields, row);
      if (table) {
        const cells = [...content.children].map(box => {
          const label = box.querySelector(":scope > label.wp-form");
          const input = label?.querySelector("input, select, textarea");
          if (input && label.firstChild?.nodeType === Node.TEXT_NODE) {
            input.setAttribute("aria-label", label.firstChild.textContent);
            label.firstChild.remove();
          }
          return el("td", {}, box);
        });
        const handle = el("th", { scope: "row", title: "Drag to reorder" }, String(i + 1));
        const tr = el("tr", {}, handle, ...cells, el("td", {}, controls));
        if (collapsed) collapseRow(tr, row, cells, collapsed, closed);
        sort(handle, i, tr);
        body.append(tr);
      } else {
        const summary = el("summary", { title: "Drag to reorder" });
        const label = () => summary.textContent = (i + 1) + ". " + (layout?.label || rowLabel(collapsed, row) || f.label);
        label();
        if (collapsed) content.addEventListener("input", label);
        const details = el("details", { open: !closed.has(row) }, summary, content, controls);
        details.addEventListener("invalid", () => details.open = true, true);
        details.ontoggle = () => details.open ? closed.delete(row) : closed.add(row);
        sort(summary, i, details);
        list.append(details);
      }
    }
    const add = row => { rows.push(row); show(rows.length - 1); };
    if (type === "flexible_content") {
      const actions = flex(...layouts.map(l => button("+ " + l.label, () => add({ acf_fc_layout: l.name }), !canAdd(l))));
      list.append(el("details", {}, el("summary", {}, f.button_label || "Add Row"), actions));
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
  if (type === "true_false") {
    const field = control(label, data, name, "checkbox", { required });
    const check = field.lastChild;
    if (+f.ui) {
      check.role = "switch";
      check.setAttribute("switch", "");
      const state = el("span");
      check.oninput = () => state.textContent = check.checked ? f.ui_on_text || "Yes" : f.ui_off_text || "No";
      check.oninput();
      field.append(state);
    }
    if (f.message) field.append(el("span", {}, f.message));
    return field;
  }
  if (["checkbox", "radio", "button_group"].includes(type)) return choices(f, label, data);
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
    const config = JSON.parse(document.getElementById("qino-data")?.textContent || "{}").wpAcf;
    const userSearch = config?.users ? config.pageId : Number(this.closest("[data-user-search]")?.dataset.userSearch);
    const values = this.values = JSON.parse(this.dataset.values || "{}");
    const hidden = el("input", { type: "hidden", name: this.getAttribute("name") || "acf" });
    const checks = [];
    const pages = new WeakMap();
    const closed = new WeakSet();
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
          input(f, data, draw, (sub, obj) => render(sub ?? [], obj, context), data === values ? pages : null, closed, userSearch), f.instructions && el("small", {}, f.instructions));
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

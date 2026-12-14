import { button, control, el, flex, grid, moveButtons, sortable } from "../../wp.acf/pub/controls.mjs";
import { expand } from "../../wp.acf/pub/rules.mjs";
import { parseDefinitions } from "../../wp.acf/pub/definitions.mjs";
import "../../wp.acf/pub/editor.mjs";
import "../../wp.acf/pub/links.mjs";

const TYPES = {
  text: "Text", textarea: "Text Area", number: "Number", range: "Range", email: "Email", url: "URL", password: "Password",
  image: "Image", file: "File", wysiwyg: "WYSIWYG Editor", oembed: "oEmbed", gallery: "Gallery",
  select: "Select", checkbox: "Checkbox", radio: "Radio Button", button_group: "Button Group", true_false: "True / False",
  link: "Link", post_object: "Post Object", page_link: "Page Link", relationship: "Relationship", taxonomy: "Taxonomy", user: "User",
  google_map: "Google Map", date_picker: "Date Picker", date_time_picker: "Date Time Picker", time_picker: "Time Picker",
  color_picker: "Color Picker", icon_picker: "Icon Picker", message: "Message", accordion: "Accordion", tab: "Tab", group: "Group",
  repeater: "Repeater", flexible_content: "Flexible Content", clone: "Clone",
};
const LOCATIONS = ["post_type", "post", "post_status", "post_template", "post_category", "post_taxonomy",
  "page", "page_parent", "page_template", "page_type", "current_user", "current_user_role", "options_page", "block",
  "taxonomy", "user_form", "user_role", "attachment", "comment", "widget", "nav_menu", "nav_menu_item"];
const KINDS = { group: "Field Groups", ui_options_page: "Options Pages", post_type: "Post Types", taxonomy: "Taxonomies" };
const key = prefix => prefix + "_" + crypto.randomUUID().replaceAll("-", "").slice(0, 13);
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const panel = (title, ...content) => el("div", { className: "u2-card" }, el("div", { className: "-head" }, title), el("div", { className: "-body" }, ...content));
const section = (title, ...content) => el("details", {}, el("summary", {}, title), ...content);

function tabs(panels) {
  return el("u2-tabs", {}, ...Object.entries(panels).flatMap(([title, panel]) => [el("h4", {}, title), panel]));
}

function download(items, filename = "acf-export.json") {
  const url = URL.createObjectURL(new Blob([JSON.stringify(items, null, 2)], { type: "application/json" }));
  el("a", { download: filename, href: url }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function duplicate(item) {
  const copy = structuredClone(item);
  const ids = new Map();
  function visit(obj) {
    if (!obj || typeof obj !== "object") return;
    const prefix = typeof obj.key === "string" && obj.key.match(/^(group|field|layout|post_type|taxonomy|ui_options_page)_/)?.[1];
    if (prefix) ids.set(obj.key, key(prefix));
    for (const child of Object.values(obj)) visit(child);
  }
  visit(copy);
  if (copy.name) copy.name += "_copy";
  if (copy.label) copy.label += " (copy)";
  if (copy.title) copy.title += " (copy)";
  if (copy.key.startsWith("ui_options_page_")) copy.menu_slug = "";
  if (copy.key.startsWith("post_type_")) copy.post_type = "";
  if (copy.key.startsWith("taxonomy_")) copy.taxonomy = "";
  function remap(obj) {
    if (!obj || typeof obj !== "object") return;
    for (const [name, value] of Object.entries(obj)) {
      if (ids.has(name)) {
        obj[ids.get(name)] = value;
        delete obj[name];
      }
      if (ids.has(value) && ["key", "field", "parent", "parent_layout", "collapsed"].includes(name)) obj[name] = ids.get(value);
      else if (["clone", "bidirectional_target"].includes(name) && Array.isArray(value)) obj[name] = value.map(id => ids.get(id) ?? id);
      else remap(value);
    }
  }
  remap(copy);
  return copy;
}

const OPERATORS = { "==": "is equal to", "!=": "is not equal to" };

function rules(owner, property, choices, options = {}) {
  const root = el("div", { className: "u2-stack" });
  const location = property === "location";
  const selector = location ? "param" : "field";
  const operators = location ? OPERATORS : { ...OPERATORS, "==empty": "has no value", "!=empty": "has any value",
    "==contains": "contains", ">": "is greater than", "<": "is less than", "==pattern": "matches pattern", "!=contains": "does not contain" };
  const create = () => ({ [selector]: location ? "post_type" : Object.keys(choices)[0] ?? "", operator: "==", value: location ? "post" : "" });
  function draw() {
    root.replaceChildren();
    const groups = owner[property] || [];
    groups.forEach((group, i) => {
      if (i) root.append("OR");
      group.forEach((rule, j) => {
        const source = control(location ? "Location" : "Field", rule, selector, choices);
        source.onchange = () => {
          const values = options[rule[selector]];
          rule.value = values ? Object.keys(values)[0] ?? "" : "";
          draw();
        };
        const operator = control("Condition", rule, "operator", operators);
        operator.onchange = draw;
        const values = options[rule[selector]];
        const page = location && ["post", "page", "page_parent"].includes(rule.param);
        const value = rule.operator.endsWith("empty") ? null : control("Value", rule, "value", values && Object.keys(values).length ? values : "text");
        if (page && value) value.lastChild.setAttribute("type", "qgcms-page");
        const remove = button("−", () => {
          group.splice(j, 1);
          if (!group.length) groups.splice(i, 1);
          if (!groups.length && !location) owner[property] = 0;
          draw();
        });
        remove.title = remove.ariaLabel = "Remove rule";
        const add = button("+ AND", () => { group.splice(j + 1, 0, create()); draw(); });
        root.append(el("div", { className: "u2-flex -rule" }, source, operator, value, flex(add, remove)));
      });
    });
    root.append(button(groups.length ? "+ OR" : "Add Rule", () => { owner[property] = [...groups, [create()]]; draw(); }));
  }
  draw();
  return root;
}

function fieldList(items, sources, layouts = false, nested = false, targets = {}) {
  const list = el("div", { className: "u2-stack -fields" });
  const open = new Set();
  const sort = sortable(items, () => {
    draw();
    list.dispatchEvent(new Event("change", { bubbles: true }));
  });
  function draw() {
    list.replaceChildren();
    if (items.length) list.append(el("small", { className: "-columns" }, "#", el("span", {}, "Label"), el("span", {}, "Name"), el("span", {}, layouts ? "Display" : "Type")));
    items.forEach((f, i) => {
      const title = el("summary", { className: "-head" });
      const refresh = () => title.replaceChildren(el("span", { className: "-columns" },
        String(i + 1), el("strong", {}, f.label || "(no label)", +f.required ? " *" : ""), el("code", {}, f.name), el("span", {}, TYPES[f.type] ?? f.type ?? f.display)));
      refresh();
      const block = el("details", { open: open.has(f) }, title);
      sort(title, i);
      block.ontoggle = () => block.open ? open.add(f) : open.delete(f);
      const label = control(layouts ? "Layout Label" : "Field Label", f, "label");
      const name = control(layouts ? "Layout Name" : "Field Name", f, "name", "text", { pattern: "[a-zA-Z0-9_\\-]*" });
      label.onchange = () => {
        if (!f.name && !["tab", "message", "accordion"].includes(f.type)) name.lastChild.value = f.name = slug(f.label);
        refresh();
      };
      const type = layouts ? control("Display", f, "display", ["block", "table", "row"]) : control("Field Type", f, "type", TYPES);
      type.onchange = () => { open.add(f); draw(); };
      const body = el("div", { className: "-body u2-stack" }, grid(type, label, name));
      block.append(body);
      block.addEventListener("input", refresh);
      if (["select", "checkbox", "radio", "button_group"].includes(f.type)) {
        const text = Object.entries(f.choices ?? {}).map(([k, v]) => k + " : " + v).join("\n");
        const choices = control("Choices · value : label", { text }, "text", "textarea");
        choices.oninput = e => f.choices = Object.fromEntries(e.target.value.split("\n").filter(Boolean).map(line => {
          const [id, ...rest] = line.split(":");
          return [id.trim(), rest.join(":").trim() || id.trim()];
        }));
        body.append(choices);
        if (f.type === "checkbox") body.append(control("Allow Custom", f, "allow_custom", "checkbox"));
        if (f.type === "radio") body.append(control("Other", f, "other_choice", "checkbox"));
        if (["radio", "button_group"].includes(f.type)) body.append(control("Allow Null", f, "allow_null", "checkbox"));
      }
      if (f.type === "repeater") {
        const labels = Object.fromEntries((f.sub_fields ?? []).filter(sub => sub.name).map(sub => [sub.key, sub.label]));
        body.append(grid(control("Layout", f, "layout", ["table", "block", "row"]), control("Collapsed", f, "collapsed", { "": "None", ...labels })));
        if (!nested) body.append(grid(control("Pagination", f, "pagination", "checkbox"), control("Rows per page", f, "rows_per_page", "number", { min: 1, placeholder: "20" })));
      }
      if (["image", "file", "gallery"].includes(f.type)) {
        body.append(control("Return Format", f, "return_format", { array: "Array", url: "URL", id: "ID" }));
        if (f.type === "gallery") body.append(control("Insert New Images", f, "insert", { append: "At the end", prepend: "At the beginning" }));
      }
      if (f.type === "taxonomy") {
        f.taxonomy ||= "category";
        f.add_term ??= 1;
        body.append(grid(control("Taxonomy", f, "taxonomy"), control("Appearance", f, "field_type", {
          checkbox: "Checkbox", multi_select: "Multi Select", radio: "Radio Buttons", select: "Select",
        })), grid(control("Return Value", f, "return_format", { id: "Term ID", object: "Term Object" }),
          control("Allow Null", f, "allow_null", "checkbox"), control("Load Terms", f, "load_terms", "checkbox"),
          control("Save Terms", f, "save_terms", "checkbox"), control("Create Terms", f, "add_term", "checkbox")));
      }
      if (["date_picker", "time_picker", "date_time_picker"].includes(f.type)) {
        body.append(grid(control("Display Format", f, "display_format"), control("Return Format", f, "return_format")));
      }
      if (f.type === "true_false") body.append(control("Message", f, "message"));
      if (f.type === "message") body.append(control("Message", f, "message", "textarea"));
      if (["select", "user", "post_object", "page_link"].includes(f.type)) body.append(flex(control("Multiple", f, "multiple", "checkbox"), control("Allow Null", f, "allow_null", "checkbox")));
      if (f.type === "clone") body.append(control("Clone", f, "clone", sources, { multiple: true }),
        grid(control("Display", f, "display", { seamless: "Seamless", group: "Group" }), control("Layout", f, "layout", ["block", "row", "table"])),
        flex(control("Prefix Field Labels", f, "prefix_label", "checkbox"), control("Prefix Field Names", f, "prefix_name", "checkbox")));
      if (layouts || ["number", "range", "gallery", "repeater", "flexible_content", "relationship"].includes(f.type)) {
        body.append(grid(control("Minimum", f, "min", "number"), control("Maximum", f, "max", "number")));
      }
      if (layouts || ["repeater", "group"].includes(f.type)) body.append(panel("Sub Fields", fieldList(f.sub_fields ??= [], sources, false, true)));
      if (f.type === "flexible_content") {
        const layouts = Object.values(f.layouts ?? {});
        const nested = fieldList(layouts, sources, true, true);
        const sync = () => f.layouts = Object.fromEntries(layouts.map(l => [l.key, l]));
        nested.addEventListener("click", sync);
        nested.addEventListener("change", sync);
        body.append(panel("Layouts", nested));
      }
      if (!layouts) {
        if (["repeater", "flexible_content"].includes(f.type)) body.append(control("Button Label", f, "button_label"));
        else if (["text", "textarea", "email", "number", "range", "url", "true_false"].includes(f.type)) {
          body.append(control("Default Value", f, "default_value", f.type === "true_false" ? "checkbox" : "text"));
        }
        const candidates = Object.fromEntries(items.filter(o => o !== f && o.name).map(o => [o.key, o.label]));
        const values = Object.fromEntries(items.map(o => [o.key, o.type === "true_false" ? { 0: "No", 1: "Yes" } : o.choices]));
        const general = el("div", { className: "u2-stack" }, ...body.children, el("small", {}, "Key · ", el("code", {}, f.key)));
        const validation = flex(control("Required", f, "required", "checkbox"));
        if (["text", "textarea", "email", "password", "url"].includes(f.type)) validation.append(control("Character Limit", f, "maxlength", "number", { min: 0 }));
        if (["image", "file", "gallery"].includes(f.type)) {
          validation.append(control("Allowed File Types", f, "mime_types", "text", { placeholder: "jpg, png, webp" }));
        }
        const presentation = grid(control("Instructions", f, "instructions", "textarea"));
        if (["text", "textarea", "email", "number", "url", "password"].includes(f.type)) presentation.append(control("Placeholder", f, "placeholder"));
        if (f.type === "true_false") presentation.append(control("Stylized UI", f, "ui", "checkbox"),
          control("On Text", f, "ui_on_text"), control("Off Text", f, "ui_off_text"));
        if (f.type === "checkbox") presentation.append(control("Toggle All", f, "toggle", "checkbox"));
        if (["checkbox", "radio", "button_group"].includes(f.type)) presentation.append(control("Layout", f, "layout", ["vertical", "horizontal"]));
        const advanced = {};
        if (!nested && ["relationship", "post_object"].includes(f.type)) {
          const toggle = control("Bidirectional", f, "bidirectional", "checkbox");
          const choices = { [f.key]: "This Field", ...targets };
          for (const other of items) {
            if (other !== f && ["relationship", "post_object"].includes(other.type)) choices[other.key] = other.label || other.name;
          }
          const target = control("Target Field", f, "bidirectional_target", choices, { multiple: true });
          const sync = () => target.hidden = !Number(f.bidirectional);
          toggle.oninput = sync;
          sync();
          advanced.Advanced = el("div", { className: "u2-stack" }, toggle, target);
        }
        body.append(tabs({
          General: general,
          Validation: validation,
          Presentation: presentation,
          "Conditional Logic": rules(f, "conditional_logic", candidates, values),
          ...advanced,
        }));
      }
      const close = button(layouts ? "Close Layout" : "Close Field", () => { block.open = false; title.focus(); });
      body.append(el("div", { className: "u2-flex -Between -actions" }, moveButtons(items, i, draw, duplicate), layouts ? el("code", {}, f.key) : null, close));
      list.append(block);
    });
    list.append(button(layouts ? "+ Add Layout" : "+ Add Field", () => {
      const f = layouts ? { key: key("layout"), name: "", label: "", display: "block", sub_fields: [] }
        : { key: key("field"), name: "", label: "", type: "text" };
      items.push(f);
      open.add(f);
      draw();
      list.lastElementChild.previousElementSibling.querySelector("input")?.focus();
    }));
  }
  draw();
  return list;
}

class Builder extends HTMLElement {
  disconnectedCallback() { this.cleanup?.(); }

  connectedCallback() {
    if (this.childElementCount) return;
    const items = JSON.parse(this.dataset.items);
    const form = this.closest("form");
    const payload = el("input", { type: "hidden" });
    form.append(payload);
    const link = params => {
      const url = new URL(this.dataset.base || location.pathname, location.href);
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return url.href;
    };
    let kind = new URL(location.href).searchParams.get("tab") || "group";
    if (!Object.hasOwn(KINDS, kind) && kind !== "tools") kind = "group";
    let dirty = () => false;
    const guard = event => {
      if (!dirty()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    this.cleanup = () => window.removeEventListener("beforeunload", guard);
    const send = (name, value) => {
      payload.name = name;
      payload.value = value;
      this.cleanup();
      HTMLFormElement.prototype.submit.call(form);
    };
    form.onsubmit = e => e.preventDefault();
    const edit = (item, original) => {
      const g = structuredClone(item);
      kind = Object.keys(KINDS).find(k => g.key.startsWith(k + "_"));
      const heading = control(kind === "group" ? "Field Group Title" : "Title", g, "title", "text", { required: true });
      g.active ??= true;
      this.replaceChildren(el("a", { href: link({ tab: kind }) }, "← " + KINDS[kind]),
        el("div", { className: "u2-flex -title" }, heading, el("button", {}, "Save Changes")));
      const preview = el("fieldset", { className: "-preview" });
      if (kind === "group") {
        const sources = Object.fromEntries(items.flatMap(other => other.fields ? [[other.key, other.title], ...other.fields.map(f => [f.key, other.title + " → " + f.label])] : []));
        const locations = Object.fromEntries(LOCATIONS.map(k => [k, k.split("_").map(word => word[0].toUpperCase() + word.slice(1)).join(" ")]));
        const values = {
          options_page: Object.fromEntries(items.filter(p => p.menu_slug).map(p => [p.menu_slug, p.title])),
          post_type: { post: "Post", page: "Page", ...Object.fromEntries(items.filter(p => p.post_type).map(p => [p.post_type, p.title])) },
          post_status: { publish: "Published", draft: "Draft", future: "Scheduled", pending: "Pending review" },
          page_type: { front_page: "Front Page", top_level: "Top Level Page", child: "Child Page", parent: "Parent Page" },
        };
        const settings = tabs({
          "Location Rules": el("div", { className: "u2-stack" }, el("strong", {}, "Show this field group if"), rules(g, "location", locations, values)),
          Presentation: grid(control("Style", g, "style", ["default", "seamless"]), control("Position", g, "position", ["normal", "side", "acf_after_title"]), control("Order No.", g, "menu_order", "number")),
          "Group Settings": grid(control("Active", g, "active", "checkbox"), control("Description", g, "description", "textarea"), control("Show in REST API", g, "show_in_rest", "checkbox")),
        });
        const targets = Object.fromEntries(items.filter(item => item.key !== g.key && item.active !== false)
          .flatMap(item => (item.fields ?? []).filter(f => ["relationship", "post_object"].includes(f.type))
            .map(f => [f.key, item.title + " → " + f.label])));
        this.append(panel("Fields", fieldList(g.fields, sources, false, false, targets)), panel("Settings", settings));
        const details = section("Preview", preview);
        details.ontoggle = () => {
          if (!details.open) return;
          const fields = el("wp-acf-fields");
          const groups = [...items.filter(item => item.key !== g.key), { ...g, active: true }];
          fields.dataset.group = JSON.stringify(expand(groups, g.key)[0]);
          preview.replaceChildren(fields);
        };
        this.append(details);
      } else if (kind === "ui_options_page") {
        this.append(grid(control("Menu Title", g, "menu_title"), control("Menu Slug", g, "menu_slug", "text", { required: true }), control("Update Button", g, "update_button"), control("Storage prefix", g, "post_id", "text", { placeholder: "options" })));
      } else {
        this.append(grid(control("Key", g, kind, "text", { required: true }), control("Singular Label", g.labels ??= {}, "singular_name"), control("Public", g, "public", "checkbox")));
      }
      if (kind !== "group") this.append(control("Active", g, "active", "checkbox"));
      const raw = el("textarea", { ariaLabel: "ACF JSON", rows: 14, style: "width:100%" });
      const [back, title, ...panels] = this.children;
      const visual = el("fieldset", { className: "-visual" }, ...panels);
      let snapshot = "";
      const changed = () => raw.value !== snapshot;
      const lock = () => {
        visual.inert = visual.disabled = heading.querySelector("input").disabled = changed();
        raw.setCustomValidity("");
      };
      const reset = () => {
        raw.value = snapshot = JSON.stringify(g, null, 2);
        lock();
      };
      const advanced = section("Advanced · ACF JSON", raw, flex(
        button("Apply JSON", () => submit(false)), button("Reset JSON", reset)));
      raw.oninput = lock;
      raw.onfocus = advanced.ontoggle = () => {
        if (advanced.open && !changed() && snapshot !== JSON.stringify(g, null, 2)) reset();
      };
      this.replaceChildren(back, title, visual, advanced, el("small", {}, "Key · ", el("code", {}, g.key)));
      original ??= items.some(i => i.key === g.key) ? JSON.stringify(g) : "";
      dirty = () => changed() || JSON.stringify(g) !== original;
      window.addEventListener("beforeunload", guard);
      const submit = persist => {
        try {
          const data = parseDefinitions(changed() ? raw.value : g);
          if (data.length !== 1 || data[0].key !== g.key) throw new Error("Keep the current key. Use Tools to import other definitions.");
          const next = data[0];
          if (next.active != null) next.active = !!Number(next.active);
          if (changed() || !persist) edit(next, original);
          if (persist && form.reportValidity()) send("json", JSON.stringify(next));
        } catch (error) {
          if (!changed()) reset();
          advanced.open = true;
          raw.setCustomValidity(error.message);
          raw.reportValidity();
        }
      };
      form.noValidate = true;
      form.onsubmit = event => {
        event.preventDefault();
        preview.disabled = true;
        if (changed() || form.reportValidity()) submit(true);
        preview.disabled = false;
      };
    };
    const list = () => {
      const nav = el("nav", { className: "wp-tabs" });
      for (const [tab, title] of Object.entries({ ...KINDS, tools: "Tools" })) {
        const anchor = el("a", { href: link({ tab }), className: tab === kind ? "-active" : "" }, title);
        if (tab === kind) anchor.setAttribute("aria-current", "page");
        nav.append(anchor);
      }
      this.replaceChildren(nav);
      if (kind === "tools") {
        const file = el("input", { type: "file", accept: ".json,application/json", multiple: true });
        const info = el("output");
        const upload = button("Import JSON", async () => {
          if (!file.files.length) return file.click();
          try {
            const data = parseDefinitions((await Promise.all(Array.from(file.files, async f => JSON.parse(await f.text())))).flat());
            if (data.some(item => items.some(old => old.key === item.key))) {
              const { confirm } = await import("@qino/u2/js/dialog/dialog.js");
              if (!await confirm("Replace definitions with matching keys?")) return;
            }
            send("json", JSON.stringify(data));
          } catch (error) { info.textContent = error.message; }
        });
        this.append(grid(panel("Import ACF JSON", flex(file, upload), info),
          panel("Export ACF JSON", el("p", {}, "Includes definitions. Page values are exchanged via WordPress Import / Export."), button("Export All", () => download(items)))));
        return;
      }
      const rows = items.filter(item => item.key.startsWith(kind + "_"));
      const group = kind === "group";
      const columns = group ? ["Title", "Location", "Fields", "Status"] : ["Title", "Key", "Status"];
      const body = el("tbody");
      const table = el("table", { className: "u2-table -definitions" },
        el("thead", {}, el("tr", {}, ...columns.map(text => el("th", { scope: "col" }, text)))), body);
      const all = el("input", { type: "checkbox" });
      const boxes = [];
      const locationLabel = rule => {
        const page = rule.param === "options_page" && items.find(p => p.menu_slug === rule.value);
        if (page && rule.operator === "==") return el("a", { href: link({ options: page.key }) }, page.title);
        const label = rule.param.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
        const value = ["post", "page", "page_parent"].includes(rule.param) && /^[1-9]\d*$/.test(rule.value)
          ? el("wp-acf-page", {}, "#" + rule.value) : null;
        if (value) value.dataset.id = rule.value;
        return el("span", {}, label, rule.operator === "!=" ? " ≠ " : " · ", value ?? String(rule.value).replaceAll("_", " "));
      };
      for (const item of rows) {
        const remove = button("Delete", async () => {
          const { confirm } = await import("@qino/u2/js/dialog/dialog.js");
          if (await confirm("Delete " + item.title + " and its values?")) send("remove", item.key);
        });
        const href = link({ group: item.key });
        const actions = el("div", { className: "wp-row-actions" }, el("a", { href }, "Edit"),
          button("Duplicate", () => edit(duplicate(item))), button("Export", () => download([item])), remove);
        for (const action of actions.querySelectorAll("button")) action.classList.add("u2-unstyle");
        remove.classList.add("-danger");
        const target = kind === "ui_options_page" && item.active !== false ? link({ options: item.key }) : href;
        const title = el("strong", {}, el("a", { href: target, title: item.key }, item.title));
        const box = el("input", { type: "checkbox", ariaLabel: "Select " + item.title });
        boxes.push(box);
        const row = el("tr", {}, el("td", {}, box, " ", title, actions));
        if (group) {
          const locations = el("td");
          for (const rules of item.location ?? []) {
            const line = el("div");
            rules.forEach((rule, i) => line.append(i ? " + " : "", locationLabel(rule)));
            locations.append(line);
          }
          row.append(locations, el("td", {}, item.fields.length));
        } else row.append(el("td", {}, item.menu_slug || item[kind] || item.key));
        row.append(el("td", {}, item.active === false ? "Inactive" : "Active"));
        [...row.cells].forEach((cell, index) => cell.dataset.label = columns[index]);
        body.append(row);
      }
      const add = button("+ Add New", () => edit({ key: key(kind), title: "", active: true,
        ...group ? { fields: [], location: [[{ param: "post_type", operator: "==", value: "post" }]] } : {} }));
      const search = el("input", { type: "search", placeholder: "Search " + KINDS[kind], ariaLabel: "Search " + KINDS[kind] });
      const toolbar = el("div", { className: "wp-toolbar" }, flex(el("h2", {}, KINDS[kind]), add));
      this.append(toolbar);
      if (!rows.length) return this.append(el("p", {}, "No entries yet."));
      toolbar.append(search);
      const action = el("select", { ariaLabel: "Bulk actions" }, new Option("Bulk actions", ""),
        new Option("Export JSON", "export"), new Option("Activate", "activate"), new Option("Deactivate", "deactivate"));
      const selected = () => rows.filter((_, i) => boxes[i].checked);
      const apply = button("Apply", () => {
        const items = selected();
        if (action.value === "export") download(items);
        else if (action.value) send(action.value, JSON.stringify(items.map(item => item.key)));
      });
      const count = el("output");
      const empty = el("p", { className: "-body" }, "No matching entries.");
      const update = () => {
        const total = boxes.filter(box => !box.disabled).length;
        const n = selected().length;
        all.checked = total > 0 && n === total;
        all.indeterminate = n > 0 && n < total;
        all.disabled = !total;
        apply.disabled = !n || !action.value;
        empty.hidden = !!total;
        count.value = n ? n + " selected" : total + " items";
      };
      all.onchange = () => {
        for (const box of boxes) if (!box.disabled) box.checked = all.checked;
        update();
      };
      body.onchange = action.onchange = update;
      const fieldTerms = list => list.flatMap(f => [f.label, f.name, f.type, TYPES[f.type],
        ...fieldTerms(f.sub_fields ?? []), ...fieldTerms(Object.values(f.layouts ?? {}))]);
      const index = rows.map(item => [item.title, item.key, item.description, item.menu_slug, item[kind],
        ...fieldTerms(item.fields ?? []), ...(item.location || []).flat().map(rule => rule.value)].join(" ").toLowerCase());
      const filters = el("div", { className: "wp-row-actions" });
      let status;
      const filter = () => {
        const query = search.value.trim().toLowerCase();
        rows.forEach((item, i) => {
          const row = body.rows[i];
          row.hidden = status != null && (item.active !== false) !== status ||
            !index[i].includes(query) && !row.textContent.toLowerCase().includes(query);
          boxes[i].disabled = row.hidden;
          if (row.hidden) boxes[i].checked = false;
        });
        update();
      };
      search.oninput = filter;
      for (const [label, active] of [["All"], ["Active", true], ["Inactive", false]]) {
        const n = rows.filter(item => active == null || (item.active !== false) === active).length;
        const tab = button(label + " (" + n + ")", () => {
          status = active;
          for (const child of filters.children) child.ariaPressed = String(child === tab);
          filter();
        });
        tab.className = "u2-unstyle";
        tab.ariaPressed = String(active == null);
        filters.append(tab);
      }
      this.append(filters, el("div", { className: "wp-toolbar" }, flex(el("label", {}, all, " Select all"), action, apply), count),
        el("div", { className: "u2-card" }, table, empty));
      update();
    };
    const active = items.find(item => item.key === this.dataset.active);
    active ? edit(active) : list();
  }
}

customElements.define("wp-acf-builder", Builder);

customElements.define("wp-acf-options", class extends HTMLElement {
  connectedCallback() {
    if (this.childElementCount) return;
    const { prefix, options } = this.dataset;
    const data = JSON.parse(options);
    const file = el("input", { type: "file", accept: ".json,application/json" });
    const hidden = el("input", { type: "hidden", name: "wpOptions" });
    const info = el("output");
    const upload = button("Import values", async () => {
      if (!file.files.length) return file.click();
      try {
        const rows = JSON.parse(await file.files[0].text());
        if (!Array.isArray(rows)) throw new Error("Expected WP-CLI option list JSON");
        const names = new Set(rows.map(row => row.option_name));
        const pairs = rows.filter(({ option_name: name }) => name?.startsWith("_" + prefix)
          ? names.has(name.slice(1)) : name?.startsWith(prefix) && names.has("_" + name));
        if (!pairs.length) throw new Error("No ACF option pairs with prefix " + prefix);
        const { confirm } = await import("@qino/u2/js/dialog/dialog.js");
        if (!await confirm("Replace matching fields on this options page?")) return;
        hidden.value = JSON.stringify(pairs);
        hidden.form.requestSubmit();
      } catch (error) { info.textContent = error.message; }
    });
    this.append(el("p", {}, "WP-CLI option list JSON · " + prefix + " · Only saved values are exported."),
      hidden, flex(file, upload, button("Export values", () => download(data, "acf-options.json"), !data.length)), info);
  }
});

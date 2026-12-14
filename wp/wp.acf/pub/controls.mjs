export function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(child => child != null));
  return node;
}

export const button = (text, onclick, disabled = false) => el("button", { type: "button", onclick, disabled }, text);
export const flex = (...children) => el("div", { className: "u2-flex" }, ...children);
export const grid = (...children) => el("div", { className: "u2-grid" }, ...children);

export function control(label, data, key, type = "text", props = {}) {
  const value = Object.hasOwn(data, key) ? data[key] : "";
  const choices = typeof type === "object";
  const input = choices ? el("select") : type === "textarea" ? el("textarea") : el("input", { type });
  Object.assign(input, props);
  if (choices) {
    const entries = Array.isArray(type) ? type.map(v => [v, v]) : Object.entries(type);
    const selected = [value].flat().map(String);
    for (const [id, text] of entries) input.add(new Option(text, id, false, selected.includes(id)));
    for (const id of selected) if (id && !entries.some(([k]) => k === id)) input.add(new Option(id, id, false, true));
  } else if (type === "checkbox") input.checked = !!Number(value);
  else input.value = value ?? "";
  input.addEventListener("input", () => {
    data[key] = type === "checkbox" ? Number(input.checked)
      : choices && input.multiple ? Array.from(input.selectedOptions, o => o.value) : input.value;
  });
  return el("label", { className: "wp-form" }, label, input);
}

export function sortable(items, redraw) {
  let dragging;
  return (handle, index, target = handle) => {
    handle.draggable = true;
    handle.ondragstart = event => {
      dragging = index;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(index + 1));
    };
    handle.ondragend = () => dragging = undefined;
    target.ondragover = event => { if (dragging != null) event.preventDefault(); };
    target.ondrop = event => {
      if (dragging == null) return;
      event.preventDefault();
      const from = dragging;
      dragging = undefined;
      if (from === index) return;
      items.splice(index, 0, ...items.splice(from, 1));
      redraw(index);
    };
  };
}

export function moveButtons(items, index, redraw, duplicate = structuredClone) {
  function move(by) {
    items.splice(index + by, 0, ...items.splice(index, 1));
    redraw(index + by);
  }
  const actions = flex(
    button("↑", () => move(-1), !index),
    button("↓", () => move(1), index === items.length - 1),
    duplicate && button("Duplicate", () => { items.splice(index + 1, 0, duplicate(items[index])); redraw(index + 1); }),
    button("Remove", () => { items.splice(index, 1); redraw(index); }),
  );
  actions.className = "wp-row-actions";
  for (const item of actions.children) item.className = "u2-unstyle";
  actions.children[0].title = "Move up";
  actions.children[1].title = "Move down";
  return actions;
}

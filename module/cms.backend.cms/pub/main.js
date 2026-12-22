import { api } from "@qino/pub/api.js";
import { alert } from "@qino/u2/js/dialog/dialog.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

// The UI choice applies on the next page load: reload, so it shows right away.
initNode("backend.cms", (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));
  const save = async (data) => {
    try {
      await node.api.post(data);
      location.reload();
    } catch (e) {
      await alert(e.message);
    }
  };
  el.querySelector("select[name=ui]")?.addEventListener("change", ({ target }) => save({ ui: target.value }));
  el.querySelector("[name=resetColor]")?.addEventListener("click", () => save({ uiColor: "" }));
  const color = el.querySelector("[name=uiColor]");
  if (!color) return;
  if (!color.getAttribute("value")) color.value = ownColor(color);
  color.addEventListener("change", () => save({ uiColor: color.value }));
});

/** The UI's own color as the field wants it, #rrggbb. */
function ownColor(el) {
  el.style.color = "var(--cms-color)";
  const rgb = getComputedStyle(el).color.match(/\d+/g).slice(0, 3);
  el.style.color = "";
  return "#" + rgb.map((n) => Number(n).toString(16).padStart(2, "0")).join("");
}

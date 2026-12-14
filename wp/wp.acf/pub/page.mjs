import { api } from "@qino/pub/api.js";

import { button, el } from "./controls.mjs";
import "./editor.mjs";

const { wpAcf } = JSON.parse(document.getElementById("qino-data").textContent);
if (wpAcf) {
  const acf = api["wp.acf"];
  const groups = await acf.editor(wpAcf.pageId).get().catch(error => {
    if (error.status === 403) return [];
    throw error;
  });
  if (groups.length) {
    const dialog = el("dialog", { closedBy: "any" }, button("Close", () => dialog.close()));
    for (const { group, values } of groups) {
      const fields = el("wp-acf-fields");
      fields.dataset.group = JSON.stringify(group);
      fields.dataset.values = JSON.stringify(values);
      const result = el("output");
      const form = el("form", {}, el("h3", {}, group.title), fields, el("button", {}, "Save Changes"), result);
      form.oninput = () => result.textContent = "";
      form.onsubmit = async e => {
        e.preventDefault();
        try {
          await acf.values(wpAcf.pageId).put({ group: group.key, values: fields.values });
          result.textContent = "Changes saved";
        } catch (error) { result.textContent = error.message; }
      };
      dialog.append(form);
    }
    const open = button("Custom Fields (" + groups.length + ")", () => dialog.showModal());
    Object.assign(open.style, { position: "fixed", insetInlineEnd: "1rem", bottom: "1rem", zIndex: 1000 });
    document.body.append(open, dialog);
  }
}

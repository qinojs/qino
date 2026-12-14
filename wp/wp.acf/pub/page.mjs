import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";

import { button, el } from "./controls.mjs";
import "./editor.mjs";

const { wpAcf } = JSON.parse(document.getElementById("qino-data").textContent);
if (wpAcf) {
  const editor = api["wp.acf"].editor(wpAcf.pageId);
  const groups = await editor.get().catch(error => {
    if (error.status === 403) return [];
    throw error;
  });
  if (groups.length) {
    const [title, close, update, saved] = await Promise.all([t`Custom Fields`, t`Close`, t`Update`, t`Changes saved`]);
    const result = el("output", { ariaLive: "polite" });
    const submit = el("button", {}, update);
    const form = el("form", { className: "u2-stack" });
    const dialog = el("dialog", { className: "qgCMS", ariaLabel: title }, form);
    form.append(el("header", { className: "u2-flex -Between" }, el("h2", {}, title), button(close, () => dialog.close())));
    const controls = new Map();
    for (const { group, values } of groups) {
      const fields = el("wp-acf-fields", { className: "-body" });
      fields.dataset.group = JSON.stringify(group);
      fields.dataset.values = JSON.stringify(values);
      controls.set(group.key, fields);
      form.append(el("details", { className: "u2-card", open: true }, el("summary", { className: "-head" }, group.title), fields));
    }
    form.append(el("footer", { className: "u2-flex -Between" }, result, submit));
    form.oninput = () => result.textContent = "";
    form.addEventListener("invalid", event => {
      for (let node = event.target; node && node !== form; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) node.open = true;
      }
    }, true);
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        const groups = Object.fromEntries([...controls].map(([key, fields]) => [key, fields.values]));
        await editor.put({ groups });
        result.textContent = saved;
        const nodes = new Set();
        for (const block of document.querySelectorAll(".wp-acf[data-page]")) {
          if (Number(block.dataset.page) !== wpAcf.pageId || !controls.has(block.dataset.group)) continue;
          const id = block.closest("[qcms-id]")?.getAttribute("qcms-id");
          if (id) nodes.add(id);
        }
        await Promise.all([...nodes].map(id => globalThis.cms?.reloadNode?.(id)));
      } catch (error) { result.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    const open = button(title + " (" + groups.length + ")", () => dialog.showModal());
    Object.assign(open.style, { position: "fixed", insetInlineEnd: "1rem", bottom: "1rem", zIndex: 1000 });
    document.body.append(open, dialog);
  }
}

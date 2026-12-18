import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.system.uncdn", (el) => {
  const nid = Number(cms.el.nid(el));

  el.addEventListener("u2-tree-expand", (e) => {
    e.load?.(async (folder) => {
      const { html } = await api.cms.node(nid).api.post({ path: folder.dataset.path });
      folder.insertAdjacentHTML("beforeend", html);
    });
  });

  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-delete]");
    if (!btn) return;
    btn.disabled = true;
    cms.reloadNode(nid, { delete: btn.dataset.delete });
  });
});

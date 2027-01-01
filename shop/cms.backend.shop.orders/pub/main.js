import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.shop.orders", (el) => {
  const nid = Number(cms.el.nid(el));
  el.addEventListener("click", async (e) => {
    const button = e.target.closest("[data-status]");
    if (!button) return;
    button.disabled = true;
    const { order } = button.closest("[data-order]").dataset;
    try {
      await api.cms.node(nid).api.post({ order, status: button.dataset.status });
    } catch (err) { // refused: an invoice partly credited
      const { alert } = await import("@qino/u2/js/dialog/dialog.js");
      await alert(err.message);
    }
    cms.reloadNode(nid, { id: order });
  });
});

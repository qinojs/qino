import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.security.tickets", (el) => {
  const { node, alert } = nodePanel(el);
  let busy = false;

  const execute = async (button, data) => {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      const response = await node.api.post(data);
      await alert(response?.message || "");
      location.reload();
    } catch (e) {
      await alert(e?.message || String(e));
    } finally {
      busy = false;
      button.disabled = false;
    }
  };

  el.addEventListener("click", (event) => {
    const revoke = event.target.closest("[data-revoke]");
    if (revoke) execute(revoke, { revoke: revoke.dataset.revoke });
  });
});

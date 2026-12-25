import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.versions", (el) => {
  const { node, alert } = nodePanel(el);

  el.addEventListener("click", async (e) => {
    const button = e.target.closest("button.-thin, button.-del-space, button.-purge");
    if (!button) return;
    const thin = button.matches(".-thin");

    button.disabled = true;
    try {
      const res = await node.api.post(thin ? { thin: 1 } : button.matches(".-purge") ? { purge: 1 } : { deleteSpace: button.dataset.space });
      if (thin) await alert((res?.deleted ?? 0) + " entries deleted");
      location.reload();
    } catch (err) {
      button.disabled = false;
      await alert(err?.message || String(err));
    }
  });
});

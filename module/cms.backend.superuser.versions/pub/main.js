import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.versions", (el) => {
  const { node, alert } = nodePanel(el);

  el.addEventListener("click", async (e) => {
    const thin = e.target.closest("button.-thin");
    const delSpace = e.target.closest("button.-del-space");
    const purge = e.target.closest("button.-purge");

    if (thin) {
      thin.disabled = true;
      const res = await node.api.post({ thin: 1 });
      await alert((res?.deleted ?? 0) + " entries deleted");
      location.reload();
    } else if (delSpace) {
      await node.api.post({ deleteSpace: delSpace.dataset.space });
      location.reload();
    } else if (purge) {
      await node.api.post({ purge: 1 });
      location.reload();
    }
  });
});

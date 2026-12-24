import { initNode } from "@qino/m/cms/pub/js/cms.js";
import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";

// Deleting goes through the api, which asks for a fresh proof first (step-up).
initNode("backend.superuser.security.auth.webauthn", (el) => {
  const { node, alert } = nodePanel(el);
  el.addEventListener("submit", async (e) => {
    const form = e.target.closest("[data-delete]");
    if (!form) return;
    e.preventDefault();
    try {
      await node.api.post({ delete: form.dataset.delete });
      form.closest("tr").remove();
    } catch (err) { await alert(err.message); }
  });
});

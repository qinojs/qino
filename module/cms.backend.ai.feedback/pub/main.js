import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

// Mark a report done, open it again or remove it; the lists follow.
initNode("backend.ai.feedback", (el) => {
  const nid = Number(cms.el.nid(el));
  const { node, alert } = nodePanel(el);

  el.addEventListener("click", async (e) => {
    const button = e.target.closest("[data-done], [data-open], [data-remove]");
    if (!button) return;
    const [action, id] = Object.entries(button.dataset)[0];
    button.disabled = true;
    const res = await node.api.post({ [action]: id }).catch((err) => ({ message: err.message }));
    if (!res?.ok) return button.disabled = false, alert(res?.message ?? "Error");
    const query = new URL(location.href).searchParams, only = (name) => query.get(name) ?? undefined;
    cms.reloadPart(nid, "reports", { kind: only("kind"), about: only("about"), done: only("done") });
    cms.reloadPart(nid, "topics", { kind: only("kind") });
  });
});

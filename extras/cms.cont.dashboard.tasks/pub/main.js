import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** What others change there should show soon: render the tile anew every minute while visible. */
const EVERY = 60_000;

initNode("cont.dashboard.tasks", (el, { signal }) => {
  const id = el.getAttribute("qcms-id"), reload = () => cms.reloadNode(id);
  el.addEventListener("change", async (e) => {
    const box = e.target.closest("input[type=checkbox]");
    if (!box) return;
    box.disabled = true;
    await api.cms.node(id).api.post({ done: Number(box.value), from: Number(box.dataset.from) }).catch((e) => console.warn("dashboard.tasks", e));
    reload(); // still there if it failed
  }, { signal });
  const timer = setInterval(() => document.hidden || el.contains(document.activeElement) || reload(), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});

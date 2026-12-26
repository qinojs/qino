import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { watch } from "../../task/pub/watch.js";

initNode("cont.my.tasks.recent", (el, { signal }) => {
  if (el.hasAttribute("data-out")) return; // signed out: nothing to watch
  const reload = () => cms.reloadNode(el.getAttribute("qcms-id"));

  // a deleted task comes back
  el.addEventListener("click", async (e) => {
    const id = e.target.closest("button")?.closest("[data-id]")?.dataset.id;
    if (!id) return;
    await api.task.task[id].restore.post().catch((e) => console.warn("task", e));
    reload();
  }, { signal });

  // a click on the text shows its description, e.g. what came out, loaded once it first opens
  el.addEventListener("toggle", async (e) => {
    const details = e.target, item = details.closest?.("[data-id]");
    if (!details.open || !item || details.dataset.loaded) return;
    details.dataset.loaded = "1";
    const box = details.appendChild(document.createElement("div"));
    box.setHTML((await api.task.task[item.dataset.id].get()).description);
  }, { capture: true, signal });

  watch(() => el.contains(document.activeElement) || el.querySelector("details[open]") || reload(), signal);
});

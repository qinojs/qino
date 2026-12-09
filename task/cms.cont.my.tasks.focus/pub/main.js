import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Others may change the tasks too (another tab, an agent), and time moves dues closer: render anew every minute. */
const EVERY = 60_000;

initNode("cont.my.tasks.focus", (el, { signal }) => {
  const reload = () => cms.reloadNode(el.getAttribute("qcms-id"));

  el.addEventListener("change", async (e) => {
    const id = e.target.closest("input[type=checkbox]")?.closest("[data-id]")?.dataset.id;
    if (!id) return;
    await api.task[id].patch({ done: e.target.checked }).catch((e) => console.warn("task", e));
    reload();
  }, { signal });

  const timer = setInterval(() => el.contains(document.activeElement) || reload(), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});

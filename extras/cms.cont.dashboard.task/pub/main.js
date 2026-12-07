import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Others may change the list too (another tab, an agent): render it anew every minute, unless typing. */
const EVERY = 60_000;

initNode("cont.dashboard.task", (el, { signal }) => {
  const reload = () => cms.reloadNode(el.getAttribute("qcms-id"));
  const fail = (e) => { console.warn("task", e); reload(); };

  el.addEventListener("change", (e) => {
    const box = e.target.closest("input[type=checkbox]");
    const id = box?.closest("[data-id]")?.dataset.id;
    if (!id) return;
    box.closest("li").classList.toggle("-done", box.checked);
    api.task[id].patch({ done: box.checked }).catch(fail);
  }, { signal });

  el.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.target.elements.title, title = input.value.trim();
    if (!title) return;
    input.disabled = true;
    await api.task.post({ title }).catch(fail);
    reload();
  }, { signal });

  const timer = setInterval(() => el.querySelector("form input")?.value || el.contains(document.activeElement) || reload(), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});

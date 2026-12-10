import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Others may change the tasks too (another tab, an agent), and time moves dues closer: render anew every minute. */
const EVERY = 60_000;
/** How long a task just done stays, marked -leaving, before the list shows without it: a click in between opens it again. */
const LEAVE = 5000;

initNode("cont.my.tasks.focus", (el, { signal }) => {
  let later;
  const reload = () => {
    clearTimeout(later);
    cms.reloadNode(el.getAttribute("qcms-id"));
  };

  el.addEventListener("change", async (e) => {
    const box = e.target.closest("input[type=checkbox]"), item = box?.closest("[data-id]");
    if (!item) return;
    clearTimeout(later);
    item.classList.toggle("-leaving", box.checked);
    await api.task.task[item.dataset.id].patch({ done: box.checked }).catch((e) => (console.warn("task", e), reload()));
    if (el.querySelector(".-leaving")) later = setTimeout(reload, LEAVE);
  }, { signal });

  // a click on the text shows its description, loaded once it first opens: links in it are to follow
  el.addEventListener("toggle", async (e) => {
    const details = e.target, item = details.closest?.("[data-id]");
    if (!details.open || !item || details.dataset.loaded) return;
    details.dataset.loaded = "1";
    const box = details.appendChild(document.createElement("div"));
    box.setHTML((await api.task.task[item.dataset.id].get()).description);
  }, { capture: true, signal });

  const timer = setInterval(() => el.contains(document.activeElement) || el.querySelector(".-leaving, details[open]") || reload(), EVERY);
  signal.addEventListener("abort", () => (clearInterval(timer), clearTimeout(later)));
});

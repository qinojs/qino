import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { question } from "../../task/pub/question.js";
import { replies } from "../../task/pub/reply.js";
import { watch } from "../../task/pub/watch.js";

/** Time moves dues closer: render anew every minute. What others change (another tab, an agent) shows at once. */
const EVERY = 60_000;
/** The list shows a task just done, marked -leaving, for some seconds more: how long until it is asked for without it, in ms. */
const LEAVE = 6000;

initNode("cont.my.tasks.focus", (el, { signal }) => {
  if (el.hasAttribute("data-out")) return; // signed out: nothing to watch
  // an answer being written stays
  const drafts = () => Array.from(el.querySelectorAll("textarea")).some((text) => text.value !== text.defaultValue);
  const reload = () => drafts() || cms.reloadNode(el.getAttribute("qcms-id"));

  replies(el, { signal, answered: reload });

  el.addEventListener("change", async (e) => {
    const box = e.target.closest("input[type=checkbox]"), item = box?.closest("[data-id]");
    if (!item) return;
    await api.task.task[item.dataset.id].patch({ done: box.checked }).catch((e) => console.warn("task", e));
    reload();
  }, { signal });

  // a click on the text shows its description, and what to answer, loaded once it first opens: links in it are to follow
  el.addEventListener("toggle", async (e) => {
    const details = e.target, item = details.closest?.("[data-id]");
    if (!details.open || !item || details.dataset.loaded) return;
    details.dataset.loaded = "1";
    const box = details.appendChild(document.createElement("div")), url = api.task.task[item.dataset.id], task = await url.get();
    box.setHTML(task.description ?? "");
    if (!task.ask) return;
    const field = await question(task, async (answer) => {
      await url.patch({ answer, done: true });
      item.querySelector("input[type=checkbox]").checked = true;
      field.remove();
      reload();
    });
    details.append(field);
  }, { capture: true, signal });

  const refresh = () => el.contains(document.activeElement) || el.querySelector("details[open], :popover-open") || reload();
  watch(refresh, signal);
  const timer = setInterval(refresh, el.querySelector(".-leaving") ? LEAVE : EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});

import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.system", (el) => {
  const alert = async (text) => (await import("@qino/u2/js/dialog/dialog.js")).alert(text);
  const nid = cms.el.nid(el);
  const node = api.cms.node(nid);

  const load = async (part) => {
    part.ariaBusy = "true";
    await cms.reloadPart(nid, part.getAttribute("cms-part")).catch((e) => part.textContent = e?.message || String(e));
    part.ariaBusy = null;
  };
  el.querySelectorAll("[cms-part][aria-busy]").forEach(load);

  // `toggle` does not bubble
  el.addEventListener("toggle", (e) => {
    const part = e.target.open && e.target.querySelector("[cms-part]:empty");
    if (part) load(part);
  }, true);

  // one after another: every check re-collects the registry, so parallel runs only pile up load
  (async () => {
    for (const box of el.querySelectorAll(".healthy_item[data-name]")) {
      const inner = await node.html.part("health-item").post({ vars: box.dataset });
      if (!inner.trim()) { box.remove(); continue; }
      box.innerHTML = inner;
      box.classList.add("-" + box.dataset.type);
    }
    if (!el.querySelector(".healthy_item")) el.querySelector(".-allok")?.removeAttribute("hidden");
  })();

  el.addEventListener("submit", async (e) => {
    const btn = e.submitter?.closest("button[data-solution]");
    if (!btn) return;
    e.preventDefault();
    const box      = btn.closest(".healthy_item");
    const solution = btn.dataset.solution;
    const formData = Object.fromEntries(new FormData(e.target));

    btn.disabled = true;
    const result = await node.api.post({ solve_health_item: { ...box.dataset, solution, formData } })
      .catch((err) => ({ response: err?.message || String(err) }));
    btn.disabled = false;

    result?.done ? box.remove() : result?.response || await alert("failed?");
    if (result?.response) await alert(result.response);
  });
});

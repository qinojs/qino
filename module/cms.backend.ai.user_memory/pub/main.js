import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

// Remove a memory that was sorted wrong; try how decide() sorts one (on the overview).
initNode("backend.ai.user_memory", (el) => {
  const nid = Number(cms.el.nid(el));
  const { node, alert } = nodePanel(el);
  const post = (data) => node.api.post(data).catch((err) => ({ message: err.message }));

  el.addEventListener("click", async (e) => {
    const button = e.target.closest("[data-remove]");
    if (!button) return;
    const res = await post({ remove: button.dataset.remove });
    if (!res?.ok) return alert(res?.message ?? "Error");
    const vars = { usr: new URL(location.href).searchParams.get("usr") };
    for (const part of el.querySelectorAll("[cms-part]")) cms.reloadPart(nid, part.getAttribute("cms-part"), vars);
  });

  el.querySelector("[data-try]")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const output = el.querySelector("output");
    output.textContent = "…";
    const res = await post({ decide: e.target.elements.content.value });
    output.textContent = res?.ok ? `${res.result.choice}${res.result.probabilities ? ` ${JSON.stringify(res.result.probabilities)}` : ""}` : res?.message ?? "Error";
  });
});

import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

initNode("backend.fin.invoice.inbox", (el) => {
  const { execute, files } = finPanel(el);

  el.addEventListener("click", (e) => {
    const button = e.target.closest("[data-supplier]");
    if (button) execute(button, { supplier: button.dataset.supplier });
  });

  el.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!form.matches("[data-read]")) return;
    e.preventDefault();
    execute(e.submitter, { read: await files(form.elements.files) });
  });
});

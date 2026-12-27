import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

initNode("backend.fin.invoice.settings", (el) => {
  const { execute, fields } = finPanel(el);
  el.addEventListener("submit", (e) => {
    const module = e.target.dataset.settings;
    if (!module) return;
    e.preventDefault();
    execute(e.submitter, { settings: { module, ...fields(e.target) } });
  });
});

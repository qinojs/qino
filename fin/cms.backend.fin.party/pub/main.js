import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

initNode("backend.fin.party", (el) => {
  const { execute, fields } = finPanel(el);

  el.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.matches("[data-create]")) execute(e.submitter, { create: fields(form) });
    else if (form.dataset.save) execute(e.submitter, { save: { ...fields(form), id: form.dataset.save } });
    else if (form.dataset.credit) execute(e.submitter, { credit: { ...fields(form), id: form.dataset.credit } });
    else return; // the filter is a plain GET form
    e.preventDefault();
  });
});

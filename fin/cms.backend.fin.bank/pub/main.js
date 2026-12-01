import "@qino/m/core/pub/js/SettingsEditor.mjs";
import { finPanel } from "../../cms.backend.fin/pub/panel.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.fin.bank", (el) => {
  const { execute, fields, files } = finPanel(el);

  el.addEventListener("submit", async (e) => {
    const form = e.target;
    if (form.matches("[data-camt]")) {
      e.preventDefault();
      // XML, or a ZIP of it: sent as they are, the server tells them apart
      execute(e.submitter, { camt: await files(form.elements.file) });
    } else if (form.matches("[data-ebics]")) {
      e.preventDefault();
      execute(e.submitter, { ebics: e.submitter?.value });
    } else if (form.dataset.assign) {
      e.preventDefault();
      execute(e.submitter, { assign: { ...fields(form), id: form.dataset.assign } });
    } // the filter is a plain GET form
  });
});

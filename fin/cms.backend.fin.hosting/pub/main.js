import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

initNode("backend.fin.hosting", (el) => {
  const { node, execute, fields } = finPanel(el);

  customElements.whenDefined("u2-combobox").then(() => {
    for (const box of el.querySelectorAll("[data-customer]")) box.source = (users, options) => node.api.post({ users }, options);
  });

  /** A source's fields (the `<template>` after the button) in a dialog; saved on OK. */
  const editSource = async (button) => {
    const { form } = await import("@qino/u2/js/dialog/dialog.js");
    const data = await form({ body: button.nextElementSibling.innerHTML, root: el });
    if (data) execute(button, { source: data });
  };

  el.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.dataset.save !== undefined) execute(e.submitter, { save: { ...fields(form), id: form.dataset.save } });
    else if (form.dataset.link) execute(e.submitter, { link: { ...fields(form), id: form.dataset.link } });
    else return; // the filter is a plain GET form
    e.preventDefault();
  });

  el.addEventListener("click", (e) => {
    const sync = e.target.closest("[data-sync]");
    if (sync) return execute(sync, { sync: true });
    const fold = e.target.closest("[data-aliases]");
    if (fold) {
      for (const row of el.querySelectorAll(`[data-alias-of="${CSS.escape(fold.dataset.aliases)}"]`)) row.hidden = !row.hidden;
      return;
    }
    const edit = e.target.closest("[data-source-dialog]");
    if (edit) return editSource(edit);
    const source = e.target.closest("[data-remove-source]");
    if (source) return execute(source, { removeSource: source.dataset.removeSource });
    const prune = e.target.closest("[data-prune]");
    if (prune) return execute(prune, { prune: true });
    const button = e.target.closest("[data-remove], [data-unlink]");
    if (!button) return;
    if (button.dataset.remove) execute(button, { remove: button.dataset.remove });
    else execute(button, { unlink: { id: button.closest("[data-domain]").dataset.domain, subscription: button.dataset.unlink } });
  });
});

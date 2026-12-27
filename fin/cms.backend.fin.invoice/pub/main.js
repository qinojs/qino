import { t as tAll } from "@qino/pub/t.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

const t = tAll.in("fin");

initNode("backend.fin.invoice", (el) => {
  const { node, execute, fields, files, filter } = finPanel(el);
  const form = el.querySelector("[data-edit]");
  const filterForm = el.querySelector("[data-filter]");
  if (filterForm) filter(filterForm, el.querySelector("[data-list]"));

  el.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.matches("[data-create]")) execute(e.submitter, { create: fields(form) });
    else if (form.dataset.request) execute(e.submitter, { request: { ...fields(form), id: form.dataset.request } });
    else if (form.dataset.record) execute(e.submitter, { record: { ...fields(form), id: form.dataset.record } });
    else if (form.dataset.send) execute(e.submitter, { send: { ...fields(form), id: form.dataset.send } });
    else if (form.dataset.sent) execute(e.submitter, { sent: { ...fields(form), id: form.dataset.sent } });
    else if (form.dataset.attach) {
      e.preventDefault();
      files(form.elements.file).then(([file]) => execute(e.submitter, { attach: { id: form.dataset.attach, file } }));
      return;
    }
    else if (!form.matches("[data-edit]")) return; // the filter applies itself (finPanel.filter); the editor saves by itself
    e.preventDefault();
  });

  el.addEventListener("click", (e) => {
    const button = e.target.closest("[data-action]");
    if (button) execute(button, { action: { action: button.dataset.action, id: button.dataset.id } });
  });

  if (form) editor(form);
  el.querySelectorAll("form[data-note]").forEach(note);
  el.querySelectorAll("iframe[data-sheets]").forEach(sheets);

  /** A printed document's A4 sheets, scaled down to the card's width and shown whole. */
  function sheets(frame) {
    const fit = () => {
      const doc = frame.contentDocument?.documentElement;
      if (!doc?.scrollWidth) return;
      doc.style.zoom = "";
      // an overflowing sheet's width counts the body's start padding, not its end padding
      if (doc.scrollWidth <= doc.clientWidth) return;
      const end = parseFloat(getComputedStyle(frame.contentDocument.body).paddingRight) || 0;
      const zoom = frame.clientWidth / (doc.scrollWidth + end);
      //frame.style.height = `${Math.ceil(doc.scrollHeight * zoom)}px`;
      doc.style.zoom = String(zoom);
    };
    frame.addEventListener("load", fit);
    new ResizeObserver(fit).observe(frame);
    fit();
  }

  /** The internal note: saved a moment after each change, the page stays. */
  function note(form) {
    const state = form.querySelector("[data-state]");
    let timer, saving = Promise.resolve();
    const save = () => {
      saving = saving.then(async () => {
        state.textContent = "…";
        try {
          const answer = await node.api.post({ note: { ...fields(form), id: form.dataset.note } });
          state.textContent = answer?.ok === false ? answer.message : "✓";
        } catch (e) {
          state.textContent = e?.message || String(e);
        }
      });
    };
    form.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(save, 600); });
  }

  /** A draft: saved a moment after each change, and the preview drawn from what was saved. */
  function editor(form) {
    const preview = el.querySelector("[data-preview]");
    const state = el.querySelector("[data-state]");
    const lines = form.querySelector("[data-lines]");
    const template = form.querySelector("template[data-line]");
    let next = lines.children.length; // a new line's fields get numbers not used yet
    let timer, saving = Promise.resolve();

    const save = () => {
      saving = saving.then(async () => {
        state.textContent = "…";
        try {
          const answer = await node.api.post({ save: { ...fields(form), id: form.dataset.edit } });
          if (answer?.ok === false) { state.textContent = answer.message; return; }
          if (preview) preview.srcdoc = answer.html;
          state.textContent = "✓";
        } catch (e) {
          state.textContent = e?.message || String(e);
        }
      });
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(save, 600); };

    form.addEventListener("input", soon);
    // the PDF of what was saved, in a tab of its own: opened at the click, or the browser blocks it
    el.querySelector("[data-pdf]")?.addEventListener("click", async () => {
      const tab = globalThis.open("about:blank");
      clearTimeout(timer);
      save();
      await saving;
      try {
        const answer = await node.api.post({ pdf: form.dataset.edit });
        if (answer?.ok === false) throw new Error(answer.message);
        (tab ?? globalThis).location = URL.createObjectURL(new Blob([Uint8Array.fromBase64(answer.pdf)], { type: "application/pdf" }));
      } catch (e) {
        tab?.close();
        state.textContent = e?.message || String(e);
      }
    });
    // dynamic: the drag attributes pull a cdn dependency that `deno check --all` cannot follow
    import("@qino/u2/attr/dropzone/dropzone.js");
    import("@qino/u2/attr/draghandle/draghandle.js");
    import("@qino/u2/js/rte/highlight.js"); // <mark> in descriptions and notes
    // a line moved: the order of the fields is the order of the lines
    lines.addEventListener("u2-dropzone-drop", (e) => e.detail?.add && soon());

    // a user picked: the invoice is theirs and takes their name and address — over what is typed
    // already only when asked
    form.querySelector("[data-user]")?.addEventListener("change", (e) => e.target.value && take(e.target.value));
    const take = async (id) => {
      const { lang, ...address } = await node.api.post({ usr: id });
      const fields = Object.entries(address).filter(([name]) => form.elements[name]);
      const typed = fields.some(([name, value]) =>
        form.elements[name].value.trim() && form.elements[name].value !== value);
      if (!typed || await (await import("@qino/u2/js/dialog/dialog.js")).confirm(await t`Take over the user's name and address?`)) {
        for (const [name, value] of fields) form.elements[name].value = value;
        // the user's language, where the invoice can be written in it
        if ([...form.elements.lang.options].some((o) => o.value === lang)) form.elements.lang.value = lang;
      }
      soon();
    };
    form.addEventListener("click", (e) => {
      if (e.target.closest("[data-add-line]")) {
        lines.insertAdjacentHTML("beforeend", template.innerHTML.replaceAll("__i__", String(next++)));
        lines.lastElementChild.querySelector("input")?.focus();
      } else if (e.target.closest("[data-remove-line]")) {
        e.target.closest("tr").remove();
        soon();
      }
    });
  }
});

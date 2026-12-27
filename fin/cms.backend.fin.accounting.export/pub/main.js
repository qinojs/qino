import { initNode } from "@qino/m/cms/pub/js/cms.js";

import { finPanel } from "../../cms.backend.fin/pub/panel.js";

initNode("backend.fin.accounting.export", (el) => {
  const { node, fields } = finPanel(el);

  // the books of the period, saved as a ZIP
  el.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!form.matches("[data-export]")) return;
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      const { ok, message, name, data } = await node.api.post({ export: fields(form) });
      if (!ok) return void await (await import("@qino/u2/js/dialog/dialog.js")).alert(message);
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([Uint8Array.fromBase64(data)], { type: "application/zip" }));
      link.download = name;
      link.click();
      URL.revokeObjectURL(link.href);
    } finally {
      e.submitter.disabled = false;
    }
  });
});

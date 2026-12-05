import { api } from "@qino/pub/api.js";
import { alert } from "@qino/u2/js/dialog/dialog.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

// The UI choice applies on the next page load: reload, so it shows right away.
initNode("backend.cms", (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));
  el.querySelector("select[name=ui]")?.addEventListener("change", async ({ target }) => {
    try {
      await node.api.post({ ui: target.value });
      location.reload();
    } catch (e) {
      await alert(e.message);
    }
  });
});

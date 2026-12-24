import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { t } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.module.own", (el) => {
  const nid = Number(cms.el.nid(el));
  const { node, alert } = nodePanel(el);

  el.querySelector("[data-create]").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector("button");
    btn.disabled = true;
    const r = await node.api.post({
      name: form.elements.name.value,
      template: form.elements.template.value,
    }).catch((e) => ({ message: e?.message || String(e) }));
    btn.disabled = false;
    // The fresh list is the feedback; only a failure has something to say.
    if (!r?.ok) return alert(r?.message || await t`Action failed.`);
    cms.reloadNode(nid);
  });
});

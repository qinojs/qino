import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.clients");

initNode("cont.my.clients", async (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));
  const [other, selfMsg, error] = await Promise.all([
    t`Log out this device?`,
    t`Log out here?`,
    t`Could not log out this device.`,
  ]);

  el.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-logout]");
    if (!btn) return;
    const self = btn.hasAttribute("data-self");
    if (!confirm(self ? selfMsg : other)) return;
    btn.disabled = true;
    let res;
    try {
      if (self) { // the own device logs itself out the normal way
        await api.core.logout.post();
        return location.reload();
      }
      res = await node.api.post({ logout_client: btn.dataset.logout });
    } catch (err) { res = err; }
    if (res?.ok) return void btn.closest("tr")?.remove();
    btn.disabled = false;
    alert(res?.message || error);
  });
});

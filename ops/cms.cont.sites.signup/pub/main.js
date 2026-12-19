import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.sites.signup", (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));

  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const msg = form.querySelector(".-msg");
    const button = form.querySelector("button");
    button.disabled = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      const response = await node.api.post("create" in form.dataset ? { create: data } : { request: data });
      if (response?.url) return location.href = response.url;
      msg.value = response?.message || "";
      button.disabled = !!response?.ok;
    } catch (e) {
      msg.value = e?.message || String(e);
      button.disabled = false;
    }
  });
});

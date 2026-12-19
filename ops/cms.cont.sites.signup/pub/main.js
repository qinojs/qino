import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.sites.signup", (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));

  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const msg = form.querySelector(".-msg");
    const button = form.querySelector("button:not([type=button])");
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

  const form = el.querySelector("form[data-request]");
  if (form) addressField(form, node);
});

/** The address follows the title until the visitor chooses one. */
function addressField(form, node) {
  const { title, name } = form.elements;
  const shown = form.querySelector(".-name"), wrong = form.querySelector(".-wrong"), choose = form.querySelector("[data-choose]");
  let timer, last = 0;

  const look = (vars) => {
    const mine = ++last;
    clearTimeout(timer);
    if (name.hidden) name.value = ""; // sent before the answer is here: the server takes the title
    timer = setTimeout(async () => {
      const found = await node.api.post({ name: vars }).catch(() => {});
      if (!found || mine !== last) return;
      if (name.hidden) shown.value = name.value = found.name;
      wrong.value = found.message;
    }, 250);
  };

  title.addEventListener("input", () => {
    if (!name.hidden) return;
    if (title.value.trim()) return look({ title: title.value });
    last++;
    clearTimeout(timer);
    name.value = wrong.value = "";
    shown.value = "…";
  });
  name.addEventListener("input", () => look({ chosen: name.value }));
  choose.addEventListener("click", () => {
    last++;
    clearTimeout(timer);
    name.hidden = false;
    name.required = shown.hidden = choose.hidden = true;
    name.focus();
  });
}

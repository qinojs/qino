import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { api } from "@qino/pub/api.js";

initNode("backend.superuser.security.auth.api_keys", (el) => {
  const nid = Number(cms.el.nid(el));
  /** Run `fn`, then show the user's keys; the form is locked meanwhile. */
  const run = async (form, user, fn) => {
    const button = form.querySelector("button");
    const msg = el.querySelector("[data-message]");
    user.disabled = button.disabled = true;
    msg.value = "";
    try {
      if (fn) await fn();
      await cms.reloadPart(nid, "list", { usr_id: user.value });
    } catch (err) { msg.value = err.message; }
    finally {
      user.disabled = false;
      button.disabled = !user.value;
    }
  };

  el.addEventListener("change", (e) => {
    const user = e.target.closest("[data-create] select[name=usr_id]");
    if (user) return run(user.form, user);
  });

  el.addEventListener("submit", (e) => {
    const form = e.target.closest("[data-create]");
    if (!form) return;
    e.preventDefault();
    const token = el.querySelector("[data-token]");
    const create = Object.fromEntries(new FormData(form));
    return run(form, form.elements.usr_id, async () => {
      const result = await api.cms.node(nid).api.post({ create });
      token.querySelector("code").textContent = result.token;
      token.hidden = false;
      form.elements.name.value = "";
    });
  });
});

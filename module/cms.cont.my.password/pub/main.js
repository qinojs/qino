import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";

import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.password");

// core asks for a fresh proof (step-up) itself before it takes the new password
initNode("cont.my.password", async (el) => {
  const form = el.matches("form") ? el : el.querySelector("form");
  if (!form) return;
  const msg = form.querySelector(".-msg");
  const done = await t`Password changed.`;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    msg.value = "";
    try {
      await api.core.password.put({ pw: form.elements.pw.value });
      form.elements.pw.value = "";
      msg.value = done;
    } catch (e) { msg.value = e?.message || String(e); }
  });
});

import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";

import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.address");

const profile = api["user.profile"];

initNode("cont.my.address", async (el) => {
  const form = el.matches("form") ? el : el.querySelector("form");
  if (!form) return;
  const msg = form.querySelector(".-msg");
  const fields = [...form.elements].filter((e) => e.name);
  const labels = { saved: await t`Saved.`, error: await t`Error loading.` };
  const show = (value = "") => void (msg.value = value);

  try {
    const data = await profile.get();
    for (const field of fields) field.value = data[field.name] ?? "";
  } catch (e) { show(labels.error + " " + (e?.message || String(e))); }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    show();
    try {
      await profile.put(Object.fromEntries(fields.map((f) => [f.name, f.value.trim()])));
      show(labels.saved);
    } catch (e) { show(e?.message || String(e)); }
  });
});

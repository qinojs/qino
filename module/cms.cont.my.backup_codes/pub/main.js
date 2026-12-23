import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.backup_codes");

const codes = api["auth.backup_codes"];

initNode("cont.my.backup_codes", async (el) => {
  const state = el.querySelector("[data-state]");
  if (!state) return; // signed out
  const shown = el.querySelector("[data-codes]");
  const button = el.querySelector("[data-generate]");
  const msg = el.querySelector(".-msg");
  const [none, create, replace, replaceConfirm, once, copy, copied, error] = await Promise.all([
    t`You have no backup codes.`,
    t`Create backup codes`,
    t`Replace with a fresh set`,
    t`A fresh set makes your current codes worthless. Continue?`,
    t`Keep these somewhere safe — they are shown this once and never again.`,
    t`Copy`,
    t`Copied.`,
    t`Error loading.`,
  ]);
  const remaining = (n) => t`${n} backup codes left.`;

  const show = (value = "") => void (msg.value = value);
  let left = 0;

  const load = async () => {
    try {
      ({ left } = await codes.get());
      state.textContent = left ? await remaining(left) : none;
      button.textContent = left ? replace : create;
      button.hidden = false;
    } catch (e) {
      state.textContent = error;
      button.hidden = true;
      show(e?.message || String(e));
    }
  };

  button.addEventListener("click", async () => {
    if (left && !confirm(replaceConfirm)) return;
    show();
    try {
      const fresh = (await codes.generate.post()).codes;
      shown.innerHTML = html`<p>${once}</p>
        <ul>${fresh.map((code) => html`<li><code>${code}</code>`)}</ul>
        <button type=button data-copy>${copy}</button>`;
      shown.hidden = false;
      shown.querySelector("[data-copy]").addEventListener("click", async () => {
        await navigator.clipboard.writeText(fresh.join("\n"));
        show(copied);
      });
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});

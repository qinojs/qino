import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.api_keys");

const apiKeys = api["auth.api_keys"];

initNode("cont.my.api_keys", async (el) => {
  const list  = el.querySelector("[data-list]");
  if (!list) return; // signed out
  const form  = el.querySelector("[data-create]");
  const name  = el.querySelector("[data-name]");
  const token = el.querySelector("[data-token]");
  const msg   = el.querySelector(".-msg");

  const [expires, empty, del] = await Promise.all([t`expires`, t`No keys yet.`, t`Really delete this key?`]);

  const load = async () => {
    try {
      const keys = await apiKeys.get();
      list.innerHTML = keys.length
        ? html`${keys.map((k) => html`<div data-key>
            <code>${k.prefix}…</code> <strong>${k.name}</strong>
            <small><u2-time datetime=${k.created * 1000} type=date></u2-time>${k.expires
              ? html` · ${expires} <u2-time datetime=${k.expires * 1000} type=date></u2-time>` : ""}</small>
            <button data-del="${k.id}" aria-label="${del}"><u2-ico icon=delete>✕</u2-ico></button>
          </div>`)}`
        : html`${empty}`;
    } catch { list.textContent = await t`Error loading.`; }
  };

  list.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-del]");
    if (!btn || !confirm(del)) return;
    msg.value = "";
    try {
      const r = await apiKeys(btn.dataset.del).delete();
      if (r.ok) btn.closest("[data-key]")?.remove();
    } catch (err) { msg.value = err.message; }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.value = "";
    try {
      const r = await apiKeys.post({ name: name.value || undefined });
      token.hidden = false;
      token.value = `${await t`Copy now — shown only once`}: ${r.token}`;
      name.value = "";
      await load();
    } catch (err) { msg.value = err.message; }
  });

  load();
});

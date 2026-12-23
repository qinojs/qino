import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.oauth");

const oauth = api["auth.oauth"];

initNode("cont.my.oauth", async (el) => {
  const list = el.querySelector("[data-links]");
  if (!list) return; // signed out
  const msg = el.querySelector(".-msg");
  const [connected, lastUsed, never, del, delConfirm, empty, error] = await Promise.all([
    t`Connected`,
    t`Last used`,
    t`Never used`,
    t`Disconnect`,
    t`Disconnect this account? You can connect it again at any time.`,
    t`No provider connected yet.`,
    t`Error loading.`,
  ]);

  // Ask for the step-up here, before leaving the page (`oauth/start` is a route and could only show
  // an error page).
  el.addEventListener("click", async (event) => {
    const link = event.target.closest("[data-connect]");
    if (!link) return;
    event.preventDefault();
    show();
    try {
      await oauth.connect.post();
      location.href = link.href;
    } catch (e) { show(e?.message || String(e)); }
  });

  const show = (value = "") => void (msg.value = value);

  const load = async () => {
    try {
      const rows = await oauth.get();
      list.innerHTML = rows.length
        ? html`${rows.map((row) => html`<div data-provider="${row.provider}" data-sub="${row.sub}">
            <p><strong>${row.provider}</strong>
              <small>${connected} <u2-time datetime=${row.created * 1000} type=date></u2-time> ·
                ${row.lastUsed
                  ? html`${lastUsed} <u2-time datetime=${row.lastUsed * 1000} type=date></u2-time>`
                  : never}</small></p>
            <button type=button data-delete>${del}</button>
          </div>`)}`
        : html`${empty}`;
    } catch (e) {
      list.textContent = error;
      show(e?.message || String(e));
    }
  };

  list.addEventListener("click", async (event) => {
    const row = event.target.closest("[data-provider]");
    if (!row || !event.target.closest("[data-delete]")) return;
    if (!confirm(delConfirm)) return;
    show();
    try {
      await oauth(row.dataset.provider)(row.dataset.sub).delete();
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});

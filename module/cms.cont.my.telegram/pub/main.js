import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";

import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.telegram");

const telegram = api["messaging.telegram"];

initNode("cont.my.telegram", async (el, { signal }) => {
  const state = el.querySelector("[data-state]");
  const msg = el.querySelector(".-msg");

  const labels = {
    connect: await t`Connect Telegram`,
    hint: await t`Press “Start” in Telegram — this page notices it by itself.`,
    connected: await t`Connected since`,
    disconnect: await t`Disconnect`,
    confirm: await t`Disconnect Telegram?`,
    error: await t`Error loading.`,
  };

  let url = ""; // the deep link, once asked for
  let until = 0; // watch for the connection until then

  const draw = (chats) => {
    state.innerHTML = chats.length
      ? html`${chats.map((c) => html`<p>${labels.connected} <u2-time datetime=${c.created * 1000} type=date></u2-time>
          ${c.username ? html` · @${c.username}` : ""}
          <button type=button data-disconnect>${labels.disconnect}</button></p>`)}`
      : url
      ? html`<p><a href="${url}" target=_blank rel=noopener data-open>${labels.connect}</a>
          <small>${labels.hint}</small></p>`
      : html`<p><button type=button data-connect>${labels.connect}</button></p>`;
  };

  /** Redraw from the server. */
  const refresh = async () => {
    try {
      const { chats } = await telegram.link.get();
      draw(chats);
      return chats.length;
    } catch (e) {
      state.textContent = labels.error;
      msg.value = e?.message || String(e);
      return 0;
    }
  };

  // Telegram cannot tell the page that Start was pressed, so watch for it while the user is in the flow
  if (signal.aborted) return;
  const poll = setInterval(async () => {
    if (!until || document.hidden) return;
    if (Date.now() > until) url = ""; // back to the button before the link expires
    if (await refresh() || !url) until = 0, url = "";
  }, 5000);
  signal.addEventListener("abort", () => clearInterval(poll));

  el.addEventListener("click", async (e) => {
    const connect = e.target.closest("[data-connect]");
    if (!connect && !e.target.closest("[data-disconnect]")) return;
    if (!connect && !confirm(labels.confirm)) return;
    msg.value = "";
    try {
      if (connect) {
        ({ url } = await telegram.link.post());
        until = Date.now() + 10 * 60_000;
      } else await telegram.link.delete();
      await refresh();
      // a popup blocker may stop this after the proof dialog; the link stays to be clicked
      if (connect) state.querySelector("[data-open]")?.click();
    } catch (err) { msg.value = err?.message || String(err); }
  });

  refresh();
});

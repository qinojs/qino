import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.totp");

const totp = api["auth.totp"];
// Browsers that don't know `one-time-code` (Firefox) would offer stale codes from their form history.
const OTC = Object.assign(document.createElement("input"), { autocomplete: "one-time-code" }).autocomplete || "off";

initNode("cont.my.totp", async (el) => {
  const list = el.querySelector("[data-apps]");
  if (!list) return; // signed out
  const setup = el.querySelector("[data-setup]");
  const start = el.querySelector("[data-start]");
  const msg = el.querySelector(".-msg");
  const [added, lastUsed, never, unnamed, del, delConfirm, empty, scan, byHand, namePh, codePh, okLabel, cancel, done, error] = await Promise.all([
    t`Set up`,
    t`Last used`,
    t`Never used`,
    t`Authenticator app`,
    t`Remove`,
    t`Remove this authenticator app?`,
    t`No authenticator app yet.`,
    t`Scan this with your authenticator app, then enter what it shows.`,
    t`Or type the secret by hand:`,
    t`What is this device called?`,
    t`6-digit code`,
    t`Confirm`,
    t`Cancel`,
    t`Set up. The app can prove it is you from now on.`,
    t`Error loading.`,
  ]);

  const show = (value = "") => void (msg.value = value);

  const load = async () => {
    try {
      const apps = await totp.get();
      list.innerHTML = apps.length
        ? html`${apps.map((app) => html`<div data-app="${app.id}">
            <p><strong>${app.label || unnamed}</strong>
              <small>${added} <u2-time datetime=${app.created * 1000} type=date></u2-time> ·
                ${app.lastUsed
                  ? html`${lastUsed} <u2-time datetime=${app.lastUsed * 1000} type=date></u2-time>`
                  : never}</small></p>
            <button type=button data-delete>${del}</button>
          </div>`)}`
        : html`${empty}`;
    } catch (e) {
      list.textContent = error;
      show(e?.message || String(e));
    }
  };

  start.addEventListener("click", async () => {
    show();
    try {
      const { secret, uri } = await totp.enrol.post();
      setup.innerHTML = html`<form>
        <p>${scan}</p>
        <u2-qrcode>${uri}</u2-qrcode>
        <p>${byHand} <code>${secret}</code></p>
        <p><input name=label placeholder="${namePh}"></p>
        <p><input name=code inputmode=numeric autocomplete=${OTC} pattern="[0-9]{6}" maxlength=6 placeholder="${codePh}" required></p>
        <button>${okLabel}</button>
        <button type=button data-cancel>${cancel}</button>
      </form>`;
      setup.hidden = false;
      start.hidden = true;
      setup.querySelector("[name=code]").focus();
    } catch (e) { show(e?.message || String(e)); }
  });

  const close = () => {
    setup.innerHTML = "";
    setup.hidden = true;
    start.hidden = false;
  };

  setup.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    show();
    try {
      await totp.enrol.verify.post({ code: form.elements.code.value.trim(), label: form.elements.label.value.trim() });
      close();
      show(done);
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  setup.addEventListener("click", (event) => {
    if (event.target.closest("[data-cancel]")) close();
  });

  list.addEventListener("click", async (event) => {
    const row = event.target.closest("[data-app]");
    if (!row || !event.target.closest("[data-delete]")) return;
    if (!confirm(delConfirm)) return;
    show();
    try {
      await totp(row.dataset.app).delete();
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});

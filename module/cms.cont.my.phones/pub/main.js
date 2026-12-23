import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.phones");

const sms = api["messaging.sms"];
// Browsers that don't know `one-time-code` (Firefox) would offer stale codes from their form history.
const OTC = Object.assign(document.createElement("input"), { autocomplete: "one-time-code" }).autocomplete || "off";

initNode("cont.my.phones", async (el) => {
  const list = el.querySelector("[data-phones]");
  if (!list) return; // signed out
  const form = el.querySelector("[data-add]");
  const msg = el.querySelector(".-msg");
  const single = el.hasAttribute("data-single");
  const [mainLabel, makeMain, verifiedLabel, pendingLabel, okLabel, resend, del, delConfirm, empty, sent, error] = await Promise.all([
    t`Main number`,
    t`Make main number`,
    t`Verified`,
    t`Enter the code sent by SMS`,
    t`Confirm`,
    t`Send code again`,
    t`Delete`,
    t`Delete this phone number?`,
    t`No phone numbers yet.`,
    t`Verification code sent.`,
    t`Error loading.`,
  ]);

  const show = (value = "") => void (msg.value = value);
  const load = async () => {
    try {
      const { phones, pending } = await sms.phones.get();
      // single: only the main one (listed first) is shown and kept
      const shown = single ? phones.slice(0, 1) : phones;
      const verified = (p) => {
        const main = p.main || shown.length === 1;
        return html`<div data-phone="${p.address}">
          <p><strong>${p.address}</strong>
            ${main ? html`<span class=u2-badge>${mainLabel}</span>` : ""}
            <small>${verifiedLabel} <u2-time datetime=${p.created * 1000} type=date></u2-time></small></p>
          ${main ? "" : html`<button type=button data-main>${makeMain}</button>`}
          ${single ? "" : html`<button type=button data-delete>${del}</button>`}
        </div>`;
      };
      const claimed = (p) => html`<div data-pending="${p.address}">
        <p><strong>${p.address}</strong></p>
        <label>${pendingLabel} <input inputmode=numeric autocomplete=${OTC} pattern="[0-9]{6}" maxlength=6 data-code required></label>
        <button type=button data-verify>${okLabel}</button>
        <button type=button data-resend>${resend}</button>
      </div>`;
      list.innerHTML = shown.length || pending.length
        ? html`${shown.map(verified)}${pending.map(claimed)}`
        : html`${empty}`;
    } catch (e) {
      list.textContent = error;
      show(e?.message || String(e));
    }
  };

  // the verified number takes the place of all others
  const replaceOthers = async (number) => {
    const { phones } = await sms.phones.get();
    for (const p of phones) if (p.address !== number) await sms.phone(p.address).delete();
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    show();
    try {
      await sms.phones.post({ number: form.elements.number.value.trim() });
      form.reset();
      show(sent);
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  list.addEventListener("click", async (event) => {
    const row = event.target.closest("[data-phone], [data-pending]");
    if (!row) return;
    const number = row.dataset.pending;
    show();
    try {
      if (event.target.closest("[data-verify]")) {
        const input = row.querySelector("[data-code]");
        if (!input.reportValidity()) return;
        await sms.phones.verify.post({ number, code: input.value.trim() });
        if (single) await replaceOthers(number);
      } else if (event.target.closest("[data-resend]")) {
        await sms.phones.post({ number });
        show(sent);
      } else if (event.target.closest("[data-main]")) {
        await sms.phone(row.dataset.phone).main.put();
      } else if (event.target.closest("[data-delete]")) {
        if (!confirm(delConfirm)) return;
        await sms.phone(row.dataset.phone).delete();
      } else return;
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});

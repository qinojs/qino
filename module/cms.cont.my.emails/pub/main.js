import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.emails");

const email = api["messaging.email"];
// Browsers that don't know `one-time-code` (Firefox) would offer stale codes from their form history.
const OTC = Object.assign(document.createElement("input"), { autocomplete: "one-time-code" }).autocomplete || "off";

initNode("cont.my.emails", async (el) => {
  const list = el.querySelector("[data-emails]");
  if (!list) return; // signed out
  const form = el.querySelector("[data-add]");
  const msg = el.querySelector(".-msg");
  const single = el.hasAttribute("data-single");
  const [mainLabel, makeMain, verifiedLabel, pendingLabel, okLabel, resend, del, delConfirm, empty, sent, error] = await Promise.all([
    t`Main address`,
    t`Make main address`,
    t`Verified`,
    t`Enter the code sent by email`,
    t`Confirm`,
    t`Send code again`,
    t`Delete`,
    t`Delete this email address?`,
    t`No email addresses yet.`,
    t`Verification code sent.`,
    t`Error loading.`,
  ]);

  const show = (value = "") => void (msg.value = value);
  const load = async () => {
    try {
      const { emails, pending } = await email.emails.get();
      // single: only the main one (listed first) is shown and kept
      const shown = single ? emails.slice(0, 1) : emails;
      const verified = (p) => {
        const main = p.main || shown.length === 1;
        return html`<div data-email="${p.address}">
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

  // the verified address takes the place of all others
  const replaceOthers = async (address) => {
    const { emails } = await email.emails.get();
    for (const p of emails) if (p.address !== address) await email.email(p.address).delete();
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    show();
    try {
      await email.emails.post({ address: form.elements.address.value.trim() });
      form.reset();
      show(sent);
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  list.addEventListener("click", async (event) => {
    const row = event.target.closest("[data-email], [data-pending]");
    if (!row) return;
    const address = row.dataset.pending;
    show();
    try {
      if (event.target.closest("[data-verify]")) {
        const input = row.querySelector("[data-code]");
        if (!input.reportValidity()) return;
        await email.emails.verify.post({ address, code: input.value.trim() });
        if (single) await replaceOthers(address);
      } else if (event.target.closest("[data-resend]")) {
        await email.emails.post({ address });
        show(sent);
      } else if (event.target.closest("[data-main]")) {
        await email.email(row.dataset.email).main.put();
      } else if (event.target.closest("[data-delete]")) {
        if (!confirm(delConfirm)) return;
        await email.email(row.dataset.email).delete();
      } else return;
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});

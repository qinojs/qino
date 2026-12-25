// Step-up with a passkey. The authenticator is the whole dialog, so this only starts it.
import { hee } from "@qino/pub/html.js";
import { t } from "@qino/pub/t.js";
import { ctx } from "@qino/pub/qino.js";

import { WebAuthn } from "./webauthn.js";

export async function prove(root) {
  root.innerHTML = `<button type=button>${hee(await t`Use passkey`)}</button><output></output>`;
  const button = root.querySelector("button"), out = root.querySelector("output");
  return new Promise((resolve) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const result = await new WebAuthn({ apiBase: ctx.appUrl + "api/auth.webauthn" }).confirm();
        if (result.ok) return resolve(true);
        out.value = result.error ?? await t`That did not work.`;
      } catch (e) {
        out.value = e?.message || String(e);
      }
      button.disabled = false;
    });
  });
}

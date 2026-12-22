// Step-up by spending one backup code.
import { proveForm } from "@qino/pub/stepUpDialog.js";
import { api } from "@qino/pub/api.js";
import { hee } from "@qino/pub/html.js";
import { t } from "@qino/pub/t.js";

export async function prove(root) {
  const { done } = await proveForm(
    root,
    `<label>${hee(await t`Backup code`)} <input name=code autocomplete=off required></label>`,
    async (form) => (await api["auth.backup_codes"].verify.post({ code: form.elements.code.value })).ok,
  );
  return done;
}

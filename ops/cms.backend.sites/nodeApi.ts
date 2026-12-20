import { getCtx, requireStepUp } from "@qino/qino";
import { ask } from "@qino/qino/sites";

import type { Node } from "@qino/qino/cms";

/** `set` (`locked`, `mb`, `mails`, `ai`) and `copy` (`to`) run directly; `remove`, `pack`, which hands out
 *  password hashes, and `enter`, an address that signs in as the site's superuser, need a fresh passkey or other step-up. */
export default async function api({ app }: Node, vars: Record<string, unknown>): Promise<unknown> {
  const { verb, name, to, locked, mb, mails, ai } = vars;
  if (verb === "copy") return ask(app, "copy", { name, to });
  if (verb === "set") {
    await ask(app, "set", { name, ...(locked !== undefined && { locked }), ...(mb !== undefined && { mb }), ...(mails !== undefined && { mails }), ...(ai !== undefined && { ai }) });
    return { ok: true };
  }
  if (verb !== "remove" && verb !== "pack" && verb !== "enter") return false;
  await requireStepUp(getCtx());
  if (verb === "enter") return { url: await ask(app, "enter", { name, superuser: true }) };
  if (verb === "remove") await ask(app, "remove", { name }); // a pack is fetched with ?sites_pack=<name>
  return { ok: true };
}

import { EVERY, updateRates } from "@qino/qino/locale.currency";

import type { Node } from "@qino/qino/cms";

export default async function (node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const { app } = node;

  if ("every" in vars) {
    const every = String(vars.every);
    if (!EVERY.includes(every)) return false;
    await app.settings["locale.currency"].update(every);
    return { every };
  }

  // Manual rate (own rates, or currencies the source lacks). Empty means "no rate", not zero.
  if ("rate" in vars) {
    const id = String(vars.rate).toUpperCase();
    if (!await app.db.one`SELECT id FROM currency WHERE id = ${id}`) return false;
    const value = String(vars.value ?? "").trim();
    if (!Number.isFinite(Number(value))) return false;
    return await app.db.table("currency").update({ id, rate_to_usd: value === "" ? null : Number(value) }) ? 1 : false;
  }

  // Fetching is the one thing that reaches outside — say why it failed, do not swallow it.
  if ("now" in vars) {
    const res = await updateRates(app).catch((e: Error) => e);
    return res instanceof Error ? { error: res.message } : res;
  }

  return false;
}

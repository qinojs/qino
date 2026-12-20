import { randB64, safeEqual, sha256hex, unixTime } from "@qino/qino";

import { isName, sign } from "./keys.ts";

import type { App } from "@qino/qino";

/** Who calls: a client, for one of its users or (`user` empty) for itself. */
export type Caller = { client: number; user: string };
type Budgets = { budget?: unknown; userBudget?: unknown };

export const month = (): string => new Date().toISOString().slice(0, 7);

const amount = (value: unknown) => {
  const usd = value === "" ? NaN : Number(value);
  if (!(usd >= 0 && usd < Infinity)) throw new Error("A budget is a number of USD a month");
  return usd;
};
const columns = ({ budget, userBudget }: Budgets) => ({
  ...budget !== undefined && { budget: amount(budget) },
  ...userBudget !== undefined && { user_budget: amount(userBudget) },
});
async function secret(name: string) {
  const value = randB64(32);
  return { key: `${name}.${value}`, key_hash: await sha256hex(value) };
}

/** A new client's key. It is kept as a hash only, so this is the one time to see it. */
export async function create(app: App, name: string, budgets: Budgets = {}): Promise<string> {
  if (!isName(name)) throw new Error("A name has letters, digits, - and _ only");
  if (await app.db.one`SELECT id FROM ai_proxy_client WHERE name = ${name}`) throw new Error(`There is a client "${name}" already`);
  const { key, key_hash } = await secret(name);
  await app.db.table("ai_proxy_client").insert({ name, key_hash, created: unixTime(), ...columns(budgets) });
  return key;
}

/** A new key; the old one and those of the client's users stop working. */
export async function renew(app: App, id: number): Promise<string> {
  const name = await app.db.one`SELECT name FROM ai_proxy_client WHERE id = ${id}`;
  if (name == null) throw new Error("There is no such client");
  const { key, key_hash } = await secret(String(name));
  await app.db.table("ai_proxy_client").update({ id, key_hash });
  return key;
}

export const setBudgets = (app: App, id: number, budgets: Budgets): Promise<unknown> =>
  app.db.table("ai_proxy_client").update({ id, ...columns(budgets) });

/** A user's own budget; null is the client's default. */
export async function setUserBudget(app: App, client: number, name: string, budget: unknown): Promise<void> {
  if (!isName(name)) throw new Error("No user name");
  if (budget == null) await app.db.exec`DELETE FROM ai_proxy_user WHERE client_id = ${client} AND name = ${name}`;
  else await app.db.table("ai_proxy_user").ensure({ client_id: client, name, budget: amount(budget) });
}

export async function identify(app: App, authorization: string): Promise<Caller | undefined> {
  const [name, a, b] = authorization.replace(/^(Bearer|DeepL-Auth-Key)\s+/i, "").split(".");
  if (!name || !a) return;
  const row = await app.db.row`SELECT id, key_hash FROM ai_proxy_client WHERE name = ${name}`;
  if (!row) return;
  const hash = String(row.key_hash);
  if (b === undefined) return safeEqual(await sha256hex(a), hash) ? { client: Number(row.id), user: "" } : undefined;
  return isName(a) && safeEqual(b, sign(hash, a)) ? { client: Number(row.id), user: a } : undefined;
}

/** What is used up this month, if something is. Calls under way are not counted yet, so a few may go beyond. */
export async function exhausted(app: App, { client, user }: Caller): Promise<string | undefined> {
  const row = await app.db.row`
    SELECT c.budget, c.user_budget,
      (SELECT budget FROM ai_proxy_user WHERE client_id = c.id AND name = ${user}) AS own,
      (SELECT SUM(cost) FROM ai_proxy_usage WHERE client_id = c.id AND month = ${month()}) AS used,
      (SELECT cost FROM ai_proxy_usage WHERE client_id = c.id AND month = ${month()} AND name = ${user}) AS user_used
    FROM ai_proxy_client c WHERE c.id = ${client}`;
  if (!row) return "There is no such client";
  if (Number(row.used ?? 0) >= Number(row.budget)) return "The AI budget of this month is used up";
  if (user && Number(row.user_used ?? 0) >= Number(row.own ?? row.user_budget)) return `The AI budget of "${user}" is used up for this month`;
}

/** Budget and use of this month: the client, and its users by name. */
export async function overview(app: App, client: number) {
  const [row, usage, own] = await Promise.all([
    app.db.row`SELECT budget, user_budget FROM ai_proxy_client WHERE id = ${client}`,
    app.db.query`SELECT name, calls, unpriced, cost FROM ai_proxy_usage WHERE client_id = ${client} AND month = ${month()} ORDER BY cost DESC, name`,
    app.db.query`SELECT name, budget FROM ai_proxy_user WHERE client_id = ${client} ORDER BY name`,
  ]);
  const userBudget = Number(row?.user_budget ?? 0);
  const used = new Map(usage.map((u) => [String(u.name), u])), budgets = new Map(own.map((u) => [String(u.name), Number(u.budget)]));
  const names = [...new Set([...used.keys(), ...budgets.keys()])].filter(Boolean);
  const sum = (key: "calls" | "unpriced" | "cost") => usage.reduce((total, u) => total + Number(u[key]), 0);
  return {
    budget: Number(row?.budget ?? 0), userBudget,
    calls: sum("calls"), unpriced: sum("unpriced"), cost: sum("cost"),
    users: Object.fromEntries(names.map((name) => {
      const u = used.get(name);
      return [name, { budget: budgets.get(name) ?? userBudget, calls: Number(u?.calls ?? 0), unpriced: Number(u?.unpriced ?? 0), cost: Number(u?.cost ?? 0) }];
    })),
  };
}

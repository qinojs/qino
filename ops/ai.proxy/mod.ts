import { sql } from "@qino/qino";

import { userKey } from "./lib/keys.ts";

import type { App, Db } from "@qino/qino";
import type { overview } from "./lib/clients.ts";

export { create, overview, renew, setBudgets, setUserBudget } from "./lib/clients.ts";
export { userKey } from "./lib/keys.ts";

export const ROUTE = "ai.proxy/";

/** A proxy as its client sees it: the address of the app it runs in, the client's key, and which of the proxy's
 *  models goes first where it can do what is asked; without one the proxy chooses. */
export type Proxy = { url: string; key: string; model?: string };
export type Overview = Awaited<ReturnType<typeof overview>>;

const endpoint = (url: string) => url.replace(/\/?$/, "/") + ROUTE;

/** Budgets and use of the client and its users; with `change`, sets a user's budget first (null: the default). */
export async function users({ url, key }: Proxy, change?: { name: string; budget: number | null }): Promise<Overview> {
  const res = await fetch(endpoint(url) + "users", {
    method: change ? "POST" : "GET",
    headers: { authorization: `Bearer ${key}`, ...change && { "content-type": "application/json" } },
    body: change && JSON.stringify(change),
    signal: AbortSignal.timeout(3000),
  });
  const data = await res.json().catch(() => undefined);
  if (!res.ok || !data) throw new Error(data?.error?.message ?? `AI proxy: HTTP ${res.status}`);
  return data;
}

/** A page or picture on the web, fetched by the proxy, for an app that reaches nothing else. */
export async function web({ url, key }: Proxy, address: string, { user, signal }: { user?: string; signal?: AbortSignal } = {}): Promise<Response> {
  return fetch(endpoint(url) + "web", {
    method: "POST",
    headers: { authorization: `Bearer ${user ? await userKey(key, user) : key}`, "content-type": "application/json" },
    body: JSON.stringify({ url: address }),
    signal,
  });
}

const NAME = "qino"; // of the provider, and of its model: the proxy has none of that name, so it chooses ("auto" is one at OpenRouter)
const CAPABILITIES = ["text", "structured", "tools", "vision", "decide", "image", "speak", "transcribe"];

/** Provider and model of the same name, one per format the proxy speaks: OpenAI's for everything, and DeepL's, so
 *  that translations go to what the proxy translates with, not by prompt to a chat model. */
const OFFERS = [
  { name: NAME, type: "openrouter", capabilities: CAPABILITIES },
  { name: `${NAME}.translate`, type: "deepl", capabilities: ["translate"] },
];

/** Makes the proxy the app's AI: providers, key and a model for everything. With `user`, on that
 *  user's budget. Writes only what differs. */
export async function connect(app: App, { url, key, model = NAME }: Proxy, user?: string): Promise<void> {
  const { db } = app, keys = app.settings.core.keys;
  if (user) key = await userKey(key, user);
  for (const { name, type, capabilities } of OFFERS) {
    if (await keys[name] !== key) await keys[name](key);
    // its own timeout lets the proxy try more than one model
    const provider = { name, type, endpoint: endpoint(url), timeout_ms: 180_000 };
    const known = await db.row`SELECT id, endpoint FROM ai_provider WHERE name = ${name}`;
    const provider_model = name === NAME ? model : name;
    if (known) {
      if (known.endpoint !== provider.endpoint) await db.table("ai_provider").update({ id: known.id, ...provider });
      await db.exec`UPDATE ai_model_provider SET provider_model = ${provider_model} WHERE provider_id = ${known.id} AND (provider_model IS NULL OR provider_model <> ${provider_model})`;
      continue;
    }
    await db.transaction(async () => {
      const provider_id = await db.table("ai_provider").insert(provider);
      const model_id = await db.one`SELECT id FROM ai_model WHERE name = ${name}` ?? await db.table("ai_model").insert({ name });
      await db.table("ai_model_provider").insert({ model_id, provider_id, provider_model });
      for (const capability of capabilities) await db.table("ai_model_capability").ensure({ model_id, capability });
    });
  }
}

/** Takes key and provider out of a database that leaves its place: a copy, a backup for someone else. */
export async function disconnect(db: Db): Promise<void> {
  const names = OFFERS.map((offer) => offer.name);
  await db.exec`DELETE FROM qg_setting WHERE ${sql.in("offset", names)} AND basis IN (SELECT id FROM qg_setting
    WHERE ${sql.id("offset")} = 'keys' AND basis IN (SELECT id FROM qg_setting WHERE ${sql.id("offset")} = 'core'))`;
  if (!(await db.listTables()).includes("ai_provider")) return;
  await db.exec`DELETE FROM ai_model_provider WHERE provider_id IN (SELECT id FROM ai_provider WHERE ${sql.in("name", names)})`;
  await db.exec`DELETE FROM ai_provider WHERE ${sql.in("name", names)}`;
}

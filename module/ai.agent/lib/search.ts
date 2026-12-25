import { errMsg, sql, sqlSearch } from "@qino/qino";
import { collection, embedded, index, search } from "@qino/qino/ai.embed";
import { hit } from "@qino/qino/score";

import type { App } from "@qino/qino";
import type { Part } from "@qino/qino/ai";

// What an agent keeps is findable by meaning: its memories and the messages of all its sessions.

/** The text of a message's content, without images. */
export const textOf = (content: string | Part[]): string =>
  typeof content === "string" ? content : content.filter(p => p.type === "text").map(p => p.text).join("\n");

const log = (e: unknown) => console.error("[ai.agent] embedding:", errMsg(e));

/** Make `text` findable (where there is an embedding collection). Resolves to the vectors it
 *  embedded; never rejects. */
export async function findable(app: App, name: string, key: Record<string, number>, text: string): Promise<number[][]> {
  return text ? index(app, name, key, text).catch((e) => (log(e), [])) : [];
}

/** The agent's memories and the messages of all its sessions, with anyone, nearest to `query`. A
 *  memory found grows stronger, as recalling does: the closer, the more. */
export async function find(app: App, agent: number, query: string): Promise<Record<string, unknown>[]> {
  const mine = sql`e.agent_id = ${agent}`;
  const hits = await search(app, { ai_agent_memory: mine, ai_session_message: mine }, query, { limit: 10 });
  const said = new Map((await app.db.query`SELECT id, session_id, time FROM ai_session_message
    WHERE ${sql.in("id", hits.flatMap((h) => h.key.message_id ?? []))}`).map((m) => [Number(m.id), m]));
  return hits.map(({ key, content, score }) => {
    if (key.memory_id) return score > 0 && hit(app.db, "ai_agent_memory_use", { memory_id: Number(key.memory_id) }, score), { memory: key.memory_id, text: content };
    const message = said.get(Number(key.message_id));
    return { session: message?.session_id, message: key.message_id, time: message?.time, text: content };
  });
}

/** The agent's role as one vector, the mean of its chunks: embedded once, again only when it changed;
 *  none without an embedding collection or role. */
export async function role(app: App, agent: number, text: string): Promise<number[] | undefined> {
  await findable(app, "ai_agent", { agent_id: agent }, text);
  const chunks = await embedded(app, "ai_agent", { agent_id: agent }).catch((e) => (log(e), []));
  return chunks.length ? chunks[0].map((_, i) => chunks.reduce((sum, v) => sum + v[i], 0) / chunks.length) : undefined;
}

/** The agents, the latest first; with `query` those whose role is nearest to it by meaning (without an
 *  embedding collection, or while embedding fails: with most of its words). */
export async function agents(app: App, query?: string, limit = 10): Promise<{ id: number; role: string; score?: number }[]> {
  const db = app.db, first = (system: unknown) => String(system ?? "").split("\n")[0];
  if (!query) return (await db.query`SELECT id, system FROM ai_agent ORDER BY id DESC LIMIT ${limit}`).map((a) => ({ id: Number(a.id), role: first(a.system) }));
  const words = async () => {
    const { where, order } = sqlSearch(query, ["system"]);
    return (await db.query`SELECT id, system FROM ai_agent WHERE ${where} ORDER BY ${order} LIMIT ${limit}`).map((a) => ({ id: Number(a.id), role: first(a.system) }));
  };
  if (!await collection(app)) return words();
  // the roles not embedded yet, before they are searched
  for (const a of await db.query`SELECT id, system FROM ai_agent WHERE id NOT IN (SELECT agent_id FROM embedding_ai_agent)`) {
    await findable(app, "ai_agent", { agent_id: Number(a.id) }, String(a.system ?? ""));
  }
  const hits = await search(app, "ai_agent", query, { limit: limit * 3 }).catch(log);
  if (!hits) return words();
  const best = new Map<number, number>();
  for (const { key, score } of hits) {
    best.getOrInsert(Number(key.agent_id), score); // its nearest chunk
  }
  const ids = [...best.keys()].slice(0, limit);
  const roles = new Map((await db.query`SELECT id, system FROM ai_agent WHERE ${sql.in("id", ids)}`).map((a) => [Number(a.id), first(a.system)]));
  return ids.filter((id) => roles.has(id)).map((id) => ({ id, role: roles.get(id)!, score: best.get(id) }));
}

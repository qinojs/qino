import { test } from "node:test";
import { App, fs, runAs } from "@qino/qino";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { collections, create, drop, index } from "@qino/qino/ai.embed";
import { hit } from "@qino/qino/score";
import { Agent } from "@qino/qino/ai.agent";

import type { Adapter } from "@qino/qino/ai";

// Answers with its context and the question; "remember:fact" and "forget:id" (of the user's) call
// those tools. It takes what says "always" for personal, and embeds what mentions a logo apart.
const fake: Adapter = {
  text: (_call, { messages }) => {
    const last = messages.at(-1), [verb, a] = String(last.content).split(":");
    if (last.role === "user" && verb === "remember") return Promise.resolve({ text: "", toolCalls: [{ id: "1", name: "memories_post", args: { content: a } }], truncated: false });
    if (last.role === "user" && verb === "forget") return Promise.resolve({ text: "", toolCalls: [{ id: "1", name: "user_memories_delete", args: { memory: Number(a) } }], truncated: false });
    return Promise.resolve({ text: `${messages[0].content} | ${last.content}`, toolCalls: [], truncated: false });
  },
  embed: (_call, { texts }) => Promise.resolve(texts.map((t: string) => t.includes("logo") ? [1, 0] : [0, 1])),
  decide: (_call, { content }) => Promise.resolve({ choice: String(content).includes("always") ? "personal" : "shared" }),
};

async function withApp(fn: (app: App) => Promise<void>) {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  for (const mod of ["ai", "ai.tools", "cron", "score", "ai.embed", "ai.discover", "ai.agent", "ai.user_memory"]) app.modules.add(new URL(`../../${mod}/plugin.ts`, import.meta.url));
  await app.init();
  app.modules.get("ai")!.plugin.aiAdapters.fake = fake;
  try {
    await app.settings.core.url("https://example.test/");
    for (const [id, username] of [[7, "ann@example.test"], [8, "bob@example.test"]] as const) await app.db.table("usr").insert({ id, username, active: true });
    await app.db.table("ai_provider").insert({ name: "fake", type: "fake", endpoint: "" });
    await app.db.table("ai_model").insert({ name: "m" });
    await app.db.table("ai_model_provider").insert({ model_id: 1, provider_id: 1 });
    for (const capability of ["text", "tools", "decide", "embed"]) await app.db.table("ai_model_capability").insert({ model_id: 1, capability });
    for (const { id } of await collections(app)) await drop(app, id);
    await create(app, "m", 2);
    await fn(app);
  } finally {
    await new Promise((r) => setTimeout(r, 60)); // the session writes 50 ms later, embeddings run in the background
    delete app.modules.get("ai")!.plugin.aiAdapters.fake;
    await app.db.close();
  }
}

test("ai.user_memory: what is about the user is theirs, with every agent, in their sessions only", () => withApp(async (app) => {
  const lead = await Agent.create(app, { system: "lead" }), designer = await Agent.create(app, { system: "designer" });
  const ann = await lead.start(7);
  assertStringIncludes((await ann.ask("remember:always German")).text, '{"id":"u1"}'); // the user's
  assertStringIncludes((await ann.ask("remember:the logo is blue")).text, '{"id":1}'); // the agent's
  assertEquals(await app.db.col`SELECT content FROM ai_user_memory WHERE usr_id = 7`, ["always German"]);

  const withDesigner = (await (await designer.start(7)).ask("hi")).text; // another agent knows it too
  assertStringIncludes(withDesigner, "## User: ann@example.test, id 7\nKnown to every agent, in every session with them.\n[u1] always German");
  assert(!withDesigner.includes("logo")); // the lead's memory stays the lead's
  const bob = (await (await lead.start(8)).ask("hi")).text; // another user does not see it
  assertStringIncludes(bob, "[1] the logo is blue");
  assert(!bob.includes("German"));

  await ann.ask("forget:1");
  assertEquals(await app.db.col`SELECT content FROM ai_user_memory`, []);
}));

test("ai.user_memory: what the user says strengthens their memories close to it, in the background", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  for (const [content, strength] of [["always apples", 1.5], ["always a round logo", 1]] as const) {
    const id = Number(await app.db.table("ai_user_memory").insert({ usr_id: 7, content }));
    await hit(app.db, "ai_user_memory_use", { memory_id: id }, strength);
    await index(app, "ai_user_memory", { usr_id: 7, memory_id: id }, content);
  }
  const order = async () => (await runAs(app, 7, "test", () => app.api["ai.user_memory"].memories.get()) as { id: number }[]).map((m) => Number(m.id));
  assertEquals(await order(), [1, 2]);
  assertStringIncludes((await session.ask("how round is the logo?")).text, "[u1] always apples\n[u2] always a round logo"); // no waiting
  for (let i = 0; i < 100 && (await order())[0] === 1; i++) await new Promise((r) => setTimeout(r, 10));
  assertEquals(await order(), [2, 1]);
}));

test("ai.user_memory: what is close to what the user says and not given yet comes to mind, as a note", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  await session.ask("hi");
  const id = Number(await app.db.table("ai_user_memory").insert({ usr_id: 7, content: "always a round logo" })); // not given: kept later
  await index(app, "ai_user_memory", { usr_id: 7, memory_id: id }, "always a round logo");
  await session.ask("how round is the logo?");
  const note = `## Possibly relevant memories about the user\n[u${id}] always a round logo`, notes = () =>
    app.db.col`SELECT message FROM ai_session_message WHERE session_id = ${session.id} AND message LIKE ${"%Possibly relevant%"}`;
  for (let i = 0; i < 100 && !(await notes()).length; i++) await new Promise((r) => setTimeout(r, 10));
  assertEquals((await notes()).map((json) => JSON.parse(String(json)).content), [note]);
  await session.ask("the logo again");
  await new Promise((r) => setTimeout(r, 60));
  assertEquals((await notes()).length, 1); // given already
}));

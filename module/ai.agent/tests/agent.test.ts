// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { App, ConflictError, fs, runAs, sql } from "@qino/qino";
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";
import { AiError } from "@qino/qino/ai";
import { collections, create, drop } from "@qino/qino/ai.embed";
import { hit } from "@qino/qino/score";

import { HINT, IN_MIND, index, list } from "../lib/memory.ts";
import { findable } from "../lib/search.ts";
import { situation } from "../lib/context.ts";
import { declare } from "../lib/declared.ts";
import { Agent, Session } from "../mod.ts";

import type { Adapter } from "@qino/qino/ai";

// Answers with its role, how many questions it has seen and the last one; asked "time?", it calls
// the tool now first; "remember:fact", "replace:id:fact", "forget:id" and "search:query" go to those
// tools, "find:what" and "call:tool" to finding and calling more; "slow" takes a moment; "hang" never answers; "fail" fails, "break" after streaming a part. It embeds what mentions a logo apart from the rest.
// What it is sent goes to `sent`.
const sent: unknown[][] = [];
// the situation, the role header, the standing hint and an empty memories header are left out of what the fake echoes
const shown = (system: string) => system.replace(/^[^]*?## Your role\n/, "").replace(`\n${HINT}`, "").replace(/\n\n## Your memories(?!\n)/, "");

// Talking live, it hands what it was given to `talked` and answers the offer reversed. Asked "hold", it
// waits for `held` (`holding` meanwhile), then calls a tool.
let talked: any, held: Promise<void> | undefined, holding = false;
const fake: Adapter = {
  live: (_call, input) => (talked = input, Promise.resolve({ sdp: [...input.sdp].reverse().join(""), close: () => Promise.resolve(), done: new Promise(() => {}) })),
  embed: (_call, { texts }) => Promise.resolve(texts.map((t: string) => t.includes("logo") ? [1, 0] : [0, 1])),
  text: async (_call, { messages, onText }) => {
    sent.push(messages);
    // as the providers: every tool call needs its result
    const results = new Set(messages.filter((m: any) => m.role === "tool").map((m: any) => m.id));
    const open = messages.flatMap((m: any) => m.toolCalls ?? []).find((c: any) => !results.has(c.id));
    if (open) throw new Error(`No tool output found for function call ${open.id}`);
    const last = messages.at(-1), asked = messages.filter((m: any) => m.role === "user");
    const typed = String(last.content).split("\n\n(internal")[0]; // without the memories it brought to mind
    if (typed === "fail") throw new Error("down");
    if (typed === "break") throw (onText?.("so far"), new AiError("broken", 502, true));
    if (typed === "hold") holding = true, await held;
    if (typed === "time?" || typed === "hold") return { text: "", toolCalls: [{ id: "1", name: "toolset_clock_get", args: {} }], truncated: false };
    const [verb, a, b] = typed.split(":");
    const call = { remember: ["memories_post", { content: a }], replace: ["memories_post", { content: b, replaces: Number(a) }], forget: ["memories_delete", { memory: Number(a) }], search: ["search_post", { query: a }],
      find: ["find_tools", { search: a }], call: ["call_tool", { name: a }] }[verb];
    if (last.role === "user" && call) return { text: "", toolCalls: [{ id: "1", name: call[0], args: call[1] }], truncated: false };
    if (typed === "slow") await new Promise((r) => setTimeout(r, 30));
    if (typed === "hang") await new Promise(() => {}); // deaf to the signal too
    const result = last.role === "tool" && JSON.parse(last.content);
    const said = last.role === "tool" ? `it is ${typeof result === "string" ? result : JSON.stringify(result)}` : last.content;
    return { text: `${shown(messages[0].content)} #${asked.length} ${said}`, toolCalls: [], truncated: false };
  },
};

async function withApp(fn: (app: App) => Promise<void>) {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  for (const mod of ["../../ai/plugin.ts", "../../ai.tools/plugin.ts", "../../cron/plugin.ts", "../../score/plugin.ts", "../../ai.embed/plugin.ts", "../../ai.discover/plugin.ts", "../plugin.ts", "./toolset/plugin.ts", "./many/plugin.ts"]) app.modules.add(new URL(mod, import.meta.url));
  await app.init();
  app.modules.get("ai")!.plugin.aiAdapters.fake = fake;
  try {
    await app.settings.core.url("https://example.test/");
    await app.db.table("usr").insert({ id: 7, username: "ann@example.test", active: true });
    await app.db.table("usr").insert({ id: 8, username: "bob@example.test", active: true });
    await app.db.table("ai_provider").insert({ name: "fake", type: "fake", endpoint: "" });
    await app.db.table("ai_model").insert({ name: "m" });
    await app.db.table("ai_model_provider").insert({ model_id: 1, provider_id: 1 });
    for (const capability of ["text", "tools", "embed"]) await app.db.table("ai_model_capability").insert({ model_id: 1, capability });
    for (const { id } of await collections(app)) await drop(app, id);
    await create(app, "m", 2);
    await fn(app);
  } finally {
    await new Promise((r) => setTimeout(r, 60)); // the session writes 50 ms later, embeddings run in the background
    delete app.modules.get("ai")!.plugin.aiAdapters.fake;
    await app.db.close();
  }
}

/** What the model has in its context, without the messages (`#7`). */
const keys = (known: Set<string>) => [...known].filter((key) => !key.startsWith("#"));

/** The time note before a question, without the time. */
const clocked = (content: unknown) => typeof content === "string" ? content.replace(/^Now: .*/, "Now") : content;

/** What the session kept: per message its role, what it says, and the model at its provider that answered. */
const kept = async (app: App, session: number) =>
  (await app.db.query`SELECT m.message, am.name AS model FROM ai_session_message m
    LEFT JOIN ai_model_provider mp ON mp.id = m.model_provider_id LEFT JOIN ai_model am ON am.id = mp.model_id
    WHERE m.session_id = ${session} ORDER BY m.id`)
    .map((row) => {
      const m = JSON.parse(String(row.message));
      return [m.role, clocked(m.content) || m.toolCalls?.[0]?.name, row.model ?? ""];
    });

test("ai.agent: a session goes on from what was said, with the agent's role and tools, and keeps it all", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead", tools: ["toolset_*"] });
  const session = await agent.start(7);
  assertEquals((await session.ask("hi")).text, "lead #1 hi");
  assertEquals((await session.ask("time?")).text, "lead #2 it is noon");
  assertEquals(await kept(app, session.id), [
    ["system", "Now", ""], ["user", "hi", ""], // the time, before the first question
    ["start", `${situation(agent.id, session.id, await app.url())}\n\n## Your role\nlead\n\n## Your memories\n${HINT}`, ""], // what the model is given, once while the cache keeps it
    ["assistant", "lead #1 hi", "m"],
    ["user", "time?", ""], ["assistant", "toolset_clock_get", "m"], ["tool", '"noon"', ""], ["assistant", "lead #2 it is noon", "m"],
  ]);
  const answered = await app.db.col`SELECT model_provider_id FROM ai_session_message
    WHERE session_id = ${session.id} AND model_provider_id IS NOT NULL`;
  assertEquals(answered.map(Number), [1, 1, 1]); // each answer: the model at its provider that gave it
  assertEquals((await (await agent.start(7)).ask("hi")).text, "lead #1 hi"); // a new session starts fresh
}));

test("ai.agent: a turn that failed amid its tool calls doesn't block the session", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead", tools: ["toolset_*"] });
  const session = await agent.start(7);
  await session.ask("hi");
  // the call kept, its result not: the turn failed in between
  await app.db.table("ai_session_message").insert({ session_id: session.id, message: JSON.stringify({ role: "assistant", content: "", toolCalls: [{ id: "x", name: "toolset_clock_get", args: {} }] }) });
  assertEquals((await session.ask("and now?")).text, "lead #2 and now?");
  const told = (sent.at(-1) as any[]).find((m) => m.role === "tool");
  assertEquals([told.id, told.content], ["x", '{"error":"No result: the turn failed"}']); // only sent, not kept
}));

test("ai.agent: memories outlast the session and are shared by all who talk with the agent", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" });
  assertEquals((await (await agent.start(7)).ask("remember:blue")).text, 'lead #1 it is {"id":1}');
  const bob = await agent.start(8);
  assertEquals((await bob.ask("hi")).text, "lead\n\n## Your memories\n[1] blue #1 hi"); // in the context
  await bob.ask("replace:1:red");
  assertStringIncludes((await (await agent.start(8)).ask("hi")).text, "[1] red #"); // from the next session on
  await bob.ask("forget:1");
  assertEquals([await app.db.one`SELECT COUNT(*) FROM ai_agent_memory`, await app.db.one`SELECT COUNT(*) FROM score_ai_agent_memory_use`], [0, 0]); // its strength goes too
  assertStringIncludes((await bob.ask("forget:1")).text, '"error":"No such memory"'); // told to the model
}));

test("ai.agent: memories renewed come first, the rest fades", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" }), session = await agent.start(7);
  for (const fact of ["apple", "zebra"]) await session.ask(`remember:${fact}`);
  for (let i = 0; i < 3; i++) await session.ask("replace:2:zebra");
  assertStringIncludes((await (await agent.start(7)).ask("hi")).text, "[2] zebra\n[1] apple");
}));

/** Until the background has embedded `count` rows of `table`. */
async function embedded(app: App, table: string, count: number) {
  for (let i = 0; i < 100 && Number(await app.db.one`SELECT COUNT(*) FROM ${sql.id(table)}`) < count; i++) await new Promise((r) => setTimeout(r, 10));
}

test("ai.agent: it finds by meaning what was said in any of its sessions, and its memories", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" });
  await (await agent.start(7)).ask("the logo is round");
  await (await agent.start(7)).ask("remember:the logo is blue");
  await embedded(app, "embedding_ai_session_message", 2);
  await embedded(app, "embedding_ai_agent_memory", 1);
  const found = (await (await agent.start(8)).ask("search:logo")).text;
  for (const part of ['{"memory":1,"text":"the logo is blue"}', '"text":"the logo is round"']) assertStringIncludes(found, part);
}));

test("ai.agent: what the user says strengthens the memories close to it, in the background", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" });
  for (const [content, strength] of [["the logo is blue", 1], ["apples are red", 1.5]] as const) {
    const id = Number(await app.db.table("ai_agent_memory").insert({ agent_id: agent.id, content }));
    await hit(app.db, "ai_agent_memory_use", { memory_id: id }, strength);
    await findable(app, "ai_agent_memory", { agent_id: agent.id, memory_id: id }, content);
  }
  assertEquals(await index(app, agent.id), `## Your memories\n${HINT}\n[2] apples are red\n[1] the logo is blue`); // the stronger first
  assertEquals((await (await agent.start(7)).ask("how round is the logo?")).text, "lead\n\n## Your memories\n[2] apples are red\n[1] the logo is blue #1 how round is the logo?"); // no waiting
  for (let i = 0; i < 100 && (await index(app, agent.id)).endsWith("logo is blue"); i++) await new Promise((r) => setTimeout(r, 10));
  assertEquals(await index(app, agent.id), `## Your memories\n${HINT}\n[1] the logo is blue\n[2] apples are red`);
}));

/** Run `fn` with the clock moved by `later(seconds)`. */
async function timeTravel(fn: (later: (seconds: number) => void) => Promise<void>) {
  const now = Date.now;
  let offset = 0;
  Date.now = () => now() + offset * 1000;
  try { await fn((seconds) => offset += seconds); } finally { Date.now = now; }
}

test("ai.agent: the time comes as a note every 5 minutes, before a question", () => withApp((app) => timeTravel(async (later) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  await session.ask("hi");
  await session.ask("again"); // within 5 minutes: no note
  later(600);
  await session.ask("back");
  const roles = async (name: string) => (await kept(app, session.id)).filter(([role]) => role === name).length;
  assertEquals([await roles("system"), await roles("start")], [2, 1]); // the cache still keeps the start
  later(4000);
  await session.ask("later");
  assertEquals([await roles("system"), await roles("start")], [3, 2]); // lost by now: the start renewed
})));

test("ai.agent: the time comes as a note every 5 minutes, before a step too", () => withApp((app) => timeTravel(async (later) => {
  const session = await (await Agent.create(app, { system: "lead", tools: ["toolset_*"] })).start(7);
  let release!: () => void;
  held = new Promise((r) => release = r), holding = false;
  const answer = session.ask("hold");
  while (!holding) await new Promise((r) => setTimeout(r, 5));
  later(600); // the turn takes long
  release();
  await answer;
  assertEquals(clocked((sent.at(-1)!.at(-1) as { content: string }).content), "Now"); // before its next step
})));

test("ai.agent: notes said during a turn come with its next step, as one", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead", tools: ["toolset_*"] })).start(7);
  let release!: () => void;
  held = new Promise((r) => release = r), holding = false;
  const answer = session.ask("hold");
  while (!holding) await new Promise((r) => setTimeout(r, 5));
  await session.note("a");
  await session.note("b");
  release();
  await answer;
  assertEquals(sent.at(-1)!.slice(-3).map((m: any) => [m.role, m.content]), [["assistant", ""], ["tool", '"noon"'], ["system", "a\n\nb"]]);
  assertEquals((await kept(app, session.id)).slice(-3).map(([role, content]) => [role, content]), [["tool", '"noon"'], ["system", "a\n\nb"], ["assistant", "lead #1 a\n\nb"]]);
}));

test("ai.agent: the api, for anyone signed in; a session only for its user", () => withApp(async (app) => {
  const agents = () => app.api["ai.agent"].agents, agent = () => app.api["ai.agent"].agent;
  const { id } = await runAs(app, 7, "test", () => agents().post({ system: "lead" })) as { id: number };
  await runAs(app, 8, "test", () => agent()(id).patch({ tools: ["*"] })); // all tools
  assert((await new Agent(app, id).allowed()).some((t) => t.name === "toolset_clock_get"));
  await runAs(app, 8, "test", () => agent()(id).patch({ tools: ["toolset_clock_get"] })); // anyone may change it; one tool by its name
  assertEquals(await runAs(app, 7, "test", () => agent()(id).get()), { id, system: "lead", tools: ["toolset_clock_get"], prefer: {} });
  for (const tools of [["toolset"], ["toolset_clock"], ["toolset*"], ["get_toolset_clock"]]) { // what names no tool is refused
    await assertRejects(() => runAs(app, 8, "test", () => agent()(id).patch({ tools })), Error, "No such tools");
    await assertRejects(() => Agent.create(app, { tools }), Error, "No such tools");
  }
  const session = (await runAs(app, 7, "test", () => agent()(id).sessions.post()) as { id: number }).id;
  const answer = await runAs(app, 7, "test", () => app.api["ai.agent"].sessions(session).ask.post({ content: "time?", wait: true })) as { text: string };
  assertEquals(answer.text, "lead #1 it is noon"); // the tools of its api paths
  assertEquals(await runAs(app, 7, "test", () => app.api["ai.agent"].sessions(session).note.post({ content: "noted" })), { ok: true });
  const { messages } = await runAs(app, 7, "test", () => app.api["ai.agent"].sessions(session).get()) as { messages: { id: number; role: string }[] };
  assertEquals(messages.map((m) => m.role), ["system", "user", "start", "assistant", "tool", "assistant", "system"]);
  assertEquals(messages.every((m) => typeof m.id === "number"), true); // a tool message's own id doesn't replace the row's
  const since = await runAs(app, 7, "test", () => app.api["ai.agent"].sessions(session).get({ after: messages.at(-2)!.id })) as { messages: { role: string }[] };
  assertEquals(since.messages.map((m) => m.role), ["system"]); // only what came after
  const bobs = [() => app.api["ai.agent"].sessions(session).get(), () => app.api["ai.agent"].sessions(session).ask.post({ content: "hi" }), () => app.api["ai.agent"].sessions(session).note.post({ content: "hi" })];
  for (const call of bobs) {
    await assertRejects(() => runAs(app, 8, "test", call), Error, "No such session"); // not bob's: neither to read nor to talk in
  }
  const { id: memory } = await runAs(app, 8, "test", () => agent()(id).memories.post({ content: "blue" })) as { id: number };
  assertEquals(await runAs(app, 7, "test", () => agent()(id).memories.get()), [{ id: memory, content: "blue" }]);
  await runAs(app, 7, "test", () => agent()(id).memories(memory).delete());
  await assertRejects(() => runAs(app, 7, "test", () => agent()(99).get()), Error, "No such agent");
}));

test("ai.agent: the model is chosen by the session's prefer, else the agent's, else the default", () => withApp(async (app) => {
  const n = await app.db.table("ai_model").insert({ name: "n" }); // clever and dear, beside m: plain and cheap
  await app.db.table("ai_model_provider").insert({ model_id: n, provider_id: 1, cost_input: 10, cost_output: 10 });
  await app.db.exec`UPDATE ai_model_provider SET cost_input = 1, cost_output = 1 WHERE model_id = 1`;
  for (const capability of ["text", "tools"]) await app.db.table("ai_model_capability").insert({ model_id: n, capability });
  for (const [model, value] of [[1, 10], [n, 50]]) await app.db.table("ai_model_score").insert({ model_id: model, metric: "intelligence", value });
  const cheap = await Agent.create(app, { system: "lead", prefer: { cost: 1 } });
  assertEquals((await (await cheap.start(7)).ask("hi")).model, "m");
  assertEquals((await (await cheap.start(7, { prefer: { quality: 1 } })).ask("hi")).model, "n"); // the session's replaces it
  assertEquals((await (await (await Agent.create(app, { system: "lead", prefer: {} })).start(7, { prefer: {} })).ask("hi")).model, "n"); // none: the default, quality first
}));

test("ai.agent: what the model is given is kept as the session starts: role with memories, tools, prefer", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead", tools: ["toolset_*"], prefer: { cost: 1 } });
  const session = await agent.start(7);
  const from = sent.length;
  for (const content of ["hi", "remember:blue", "time?"]) await session.ask(content);
  await session.note("the logo is round"); // at its place from the next turn on
  await session.ask("hi");
  assertEquals(sent.at(-1)!.slice(-2), [{ role: "system", content: "the logo is round" }, { role: "user", content: "hi" }]);
  await app.db.table("ai_agent").update(agent.id, { system: "boss", tools: "[]" }); // changed meanwhile
  assertStringIncludes((await session.ask("time?")).text, "lead #5 it is {\"error\":\"No longer available: toolset_clock_get\""); // as given; runs only while still the agent's
  const calls = sent.slice(from).map((messages) => JSON.stringify(messages));
  for (const [i, call] of calls.entries()) if (i) assertEquals(call.slice(0, calls[i - 1].length - 1), calls[i - 1].slice(0, -1)); // only added to
  const kept = (await app.db.col`SELECT message FROM ai_session_message WHERE session_id = ${session.id} ORDER BY id`).map((json) => JSON.parse(String(json)));
  const [given, ...again] = kept.filter((m) => m.role === "start");
  assertEquals([given.content, again.length], [`${situation(agent.id, session.id, await app.url())}\n\n## Your role\nlead\n\n## Your memories\n${HINT}`, 0]); // given once
  assertEquals(kept.filter((m) => m.role === "system").map((m) => clocked(m.content)), ["Now", "the logo is round"]); // the notes
  assertEquals(given.tools.map((t: { name: string }) => t.name), ["memories_post", "memories_delete", "search_post", "toolset_clock_get"]);
  assertEquals(keys(await session.known()), ["memories_post", "memories_delete", "search_post", "toolset_clock_get"]); // no memory yet as it started
  assertEquals(given.prefer, { cost: 1 });
  const next = await agent.start(7);
  assertEquals((await next.ask("hi")).text, "boss\n\n## Your memories\n[1] blue #1 hi"); // the next session
  assertEquals(keys(await next.known()), ["memories_post", "memories_delete", "search_post", "1"]); // its memories by id
}));

test("ai.agent: a failure is kept, but not sent again", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  await assertRejects(() => session.ask("fail"), Error, "down");
  assertEquals((await session.ask("hi")).text, "lead #2 hi");
  assertEquals((await kept(app, session.id)).map(([role]) => role), ["system", "user", "start", "error", "user", "assistant"]);
  const ids = (await app.db.col`SELECT id FROM ai_session_message WHERE session_id = ${session.id} ORDER BY id`).map(Number);
  const known = await session.known();
  assertEquals(ids.map((id) => known.has(`#${id}`)), ids.map((_, i) => i !== 3)); // all but the failure
}));

test("ai.agent: one turn after the other in a session", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  const [first, second] = await Promise.all([session.ask("slow"), new Session(app, session.id).ask("then")]); // another handle, the same session
  assertEquals([first.text, second.text], ["lead #1 slow", "lead #2 then"]); // the second saw the first
}));

test("ai.agent: with more than 20 tools, it is given those closest to its role and finds and calls the others", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "logo designer", tools: ["many_*", "toolset_*"] });
  const session = await agent.start(7);
  await session.ask("hi");
  const given = (await app.db.col`SELECT message FROM ai_session_message WHERE session_id = ${session.id} ORDER BY id`)
    .map((json) => JSON.parse(String(json))).find((m) => m.role === "start");
  const names = given.tools.map((t: { name: string }) => t.name);
  assertEquals(names.length, 3 + 15 + 2); // its own, the 15 closest, find_tools and call_tool
  assertEquals([names.includes("many_logo_get"), names.slice(-2)], [true, ["find_tools", "call_tool"]]);
  assertStringIncludes((await session.ask("find:draw a logo")).text, '"name":"many_logo_get"');
  const missing = Array.from({ length: 24 }, (_, i) => `many_tool${i}_get`).find((name) => !names.includes(name))!;
  assertStringIncludes((await session.ask(`call:${missing}`)).text, `it is ${missing.slice(9, -4)}`);
  assertStringIncludes((await session.ask("call:core_t_post")).text, '"error":"Not one of your tools: core_t_post"');
}));

test("ai.agent: its tools by nearness to its role, and which a session starts with", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "logo designer", tools: ["many_*", "toolset_*"] });
  const tools = await agent.tools(), paths = tools.filter((t) => !t.always);
  assertEquals(paths[0].tool.name, "many_logo_get"); // the nearest to its role first
  assert(paths[0].score! > paths.at(-1)!.score!);
  assertEquals(paths.filter((t) => t.given).length, 15); // with many, the 15 closest
  assertEquals(tools.filter((t) => t.always).map((t) => t.tool.name).slice(-2), ["find_tools", "call_tool"]); // its own, and to find the others
  const few = await (await Agent.create(app, { system: "lead", tools: ["toolset_*"] })).tools();
  assert(few.length > 3 && few.every((t) => t.given)); // with few, all
}));

test("ai.agent: agents are found by their role, embedded once", () => withApp(async (app) => {
  const agents = () => (app.api as any)["ai.agent"].agents, agent = () => (app.api as any)["ai.agent"].agent;
  const designer = await Agent.create(app, { system: "logo designer\nmakes logos" });
  await Agent.create(app, { system: "lead" });
  await new Promise((r) => setTimeout(r, 20)); // roles are embedded in the background
  const found = await runAs(app, 7, "test", () => agents().get(undefined, { search: "a logo" })) as { id: number; role: string; score: number }[];
  assertEquals([found[0].id, found[0].role], [designer.id, "logo designer"]); // the nearest first, its role's first line
  assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM embedding_ai_agent`), 3); // and toolset/clockwork, declared
  await runAs(app, 7, "test", () => agent()(designer.id).patch({ system: "lead too" })); // changed: embedded again
  await new Promise((r) => setTimeout(r, 20));
  assertEquals(await app.db.col`SELECT content FROM embedding_ai_agent WHERE agent_id = ${designer.id}`, ["lead too"]);
}));

test("ai.agent: cancel stops the answer on its way, even one that never comes, and the session goes on", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" }), session = await agent.start(7);
  const hung = session.ask("hang");
  await new Promise((r) => setTimeout(r, 20));
  const next = session.ask("hello"); // waits for its turn
  assert(session.running);
  assert(session.cancel());
  await assertRejects(() => hung, Error, "Cancelled");
  assertStringIncludes((await next).text, "hello");
  assertEquals(session.cancel(), false); // nothing on its way
  assertEquals(session.running, false);
}));

test("ai.agent: what a step said before it broke off stays, marked", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" }), session = await agent.start(7);
  await assertRejects(() => session.ask("break"), Error, "broken");
  assertEquals((await kept(app, session.id)).slice(-2), [["assistant", "so far\n\n(interrupted)", ""], ["error", "broken", ""]]);
}));

test("ai.agent: asked over the api, the agent answers in the background; the answer is kept", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" }), session = await agent.start(7);
  const api = app.api["ai.agent"].sessions(session.id);
  assertEquals(await runAs(app, 7, "test", () => api.ask.post({ content: "slow" })), { running: true });
  assert(session.running);
  while (session.running) await new Promise((r) => setTimeout(r, 10));
  assertEquals((await kept(app, session.id)).at(-1), ["assistant", "lead #1 slow", "m"]);
}));

test("ai.agent: talking live, the agent's voice knows its role and the session so far, hands big tasks over in writing, and all is kept", () => withApp(async (app) => {
  await app.db.table("ai_model_capability").insert({ model_id: 1, capability: "live" });
  const agent = await Agent.create(app, { system: "lead" }), session = await agent.start(7);
  await session.ask("hello");
  assertEquals(await session.live("offer"), "reffo");
  assertStringIncludes(talked.instructions, "## Your role\nlead");
  assertStringIncludes(talked.instructions, "## The session so far\nuser: hello\nassistant: lead #1 hello");
  await talked.onMessage({ role: "user", content: "and now?" });
  const delegate = talked.tools.find((tool: any) => tool.name === "delegate_task");
  assertEquals(await talked.onToolCall({ id: "1", name: delegate.name, args: { task: "sum up" } }), '"lead #3 sum up"'); // the agent in writing answered
  assertEquals((await kept(app, session.id)).slice(-3).map(([role, content]) => [role, content]), [["user", "and now?"], ["user", "sum up"], ["assistant", "lead #3 sum up"]]);
}));

test("ai.agent: a module's declared agents follow their file, by name", () => withApp(async (app) => {
  const row = await app.db.row`SELECT id, system, tools, prefer FROM ai_agent WHERE name = ${"toolset/clockwork"}`;
  assertEquals([row?.system, JSON.parse(String(row?.tools)), JSON.parse(String(row?.prefer))], ["You tell the time.", ["toolset_*"], { cost: 2 }]);

  const mod = app.modules.get("toolset")!; // the site's copy wins; the id, and with it memories and sessions, stays
  await fs.mkdir(mod.data + "agents/");
  await fs.write(mod.data + "agents/clockwork.md", "---\ntools: []\n---\nOwn role.");
  await declare(app);
  assertEquals(await app.db.row`SELECT id, system FROM ai_agent WHERE name = ${"toolset/clockwork"}`, { id: row!.id, system: "Own role." });
  // its file sets it: changed here, the next start would undo it
  await assertRejects(() => runAs(app, 7, "test", () => (app.api as any)["ai.agent"].agent(Number(row!.id)).patch({ system: "x" })), ConflictError);
}));

test("ai.agent: a declared agent is found by name, declared now when its module came after the start", () => withApp(async (app) => {
  await app.db.query`DELETE FROM ai_agent WHERE name = ${"toolset/clockwork"}`; // as if installed since the start
  const agent = await Agent.named(app, "toolset/clockwork");
  assertEquals(agent?.id, Number(await app.db.one`SELECT id FROM ai_agent WHERE name = ${"toolset/clockwork"}`));
  assertEquals((await Agent.named(app, "toolset/clockwork"))?.id, agent?.id);
  assertEquals(await Agent.named(app, "toolset/none"), undefined);
}));

test("ai.agent: the strongest memories go into the context, as many as fit in IN_MIND characters", () => withApp(async (app) => {
  const agent = await Agent.create(app, { system: "lead" });
  const long = (c: string) => c.repeat(IN_MIND / 3);
  for (const [content, strength] of [[long("a"), 1], [long("b"), 3], [long("c"), 2], ["short", 0.5]] as const) {
    const id = Number(await app.db.table("ai_agent_memory").insert({ agent_id: agent.id, content }));
    await hit(app.db, "ai_agent_memory_use", { memory_id: id }, strength);
  }
  assertEquals((await list(app, agent.id, IN_MIND)).map((m) => m.content[0]), ["b", "c", "a"]); // "short" no longer fits
  assertEquals((await list(app, agent.id)).length, 4); // without a budget: all
}));

test("ai.agent: reading what the model is given keeps nothing; a turn keeps its start once", () => withApp(async (app) => {
  const session = await (await Agent.create(app, { system: "lead" })).start(7);
  await session.context();
  assertEquals(await kept(app, session.id), []); // only read
  await session.ask("hi");
  await Promise.all([session.context(), session.context()]);
  assertEquals((await kept(app, session.id)).filter(([role]) => role === "start").length, 1);
}));

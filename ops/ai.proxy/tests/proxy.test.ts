import { after, before, test } from "node:test";
import { App, Db } from "@qino/qino";
import * as ai from "@qino/qino/ai";
import { aiAdapters, aiCapabilities, aiDbSchema, assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { connect, create, overview, renew, setBudgets, setUserBudget, userKey, users, web } from "../mod.ts";
import { init } from "../plugin.ts";
import schema from "../dbschema.json" with { type: "json" };

import type { Adapter } from "@qino/qino/ai";

// Two apps as far as ai needs them: one with the models, one that has only the proxy. Between them the
// real adapter and the real endpoint, so what is tested is that both speak the same.
const URL_ = "http://proxy.test/";
// deno-lint-ignore no-explicit-any
const asked: any[] = [];
let fail = "";
const model: Adapter = {
  text: (call, input) => {
    asked.push(input);
    if (fail) return Promise.reject(new ai.AiError(fail));
    call.usage(1000, 500);
    const last = input.messages.at(-1);
    if (last.content === "use it") return Promise.resolve({ text: "", toolCalls: [{ id: "c1", name: "add", args: { a: 1 }, extra_content: { sig: "s" } }], truncated: false });
    for (const part of ["Hel", "lo"]) input.onText?.(part);
    return Promise.resolve({ text: "Hello", toolCalls: [], truncated: last.content === "long" });
  },
  structured: (call, input) => (asked.push(input), call.usage(10, 10), Promise.resolve({ n: 1 })),
  decide: (call, { questions }) => {
    call.usage(100);
    return Promise.resolve(Object.fromEntries(Object.entries<ai.Question>(questions).map(([name, { options }]) => [name, options
      ? { choice: "side", probabilities: { top: .2, side: .8 } } : { choice: "yes", probabilities: { yes: .9, no: .1 } }])));
  },
  embed: (_call, { texts }) => Promise.resolve(texts.map((t: string) => [t.length])),
  translate: (call, { text, to, format }) => (call.usage(10), Promise.resolve([text].flat().map((t: string) => `${to}:${format ?? ""}:${t}`))),
  image: () => Promise.resolve(["data:image/png;base64,AAAA", "https://x.test/a.png"]),
  speak: () => Promise.resolve("data:audio/wav;base64,AAAA"),
  transcribe: (call, { file }) => (call.usage(7), Promise.resolve({ kind: "qino.transcript", version: 1, text: file.name, segments: [{ text: file.name }] })),
};

async function fakeApp(plugins: unknown[], schemas: unknown[]) {
  const db = new Db("sqlite::memory:");
  // deno-lint-ignore no-explicit-any
  const merged = { properties: Object.assign({}, ...schemas.map((s: any) => s.properties)) };
  await db.migrate(merged, { patch: true });
  db.schema = merged;
  await db.loadTables();
  const app = new App({ dir: "/tmp/qino-ai-proxy-test/", db: "sqlite::memory:" });
  // deno-lint-ignore no-explicit-any
  const keys: any = new Proxy({} as Record<string, string>, { get: (all, name: string) => Object.assign((v: string) => { all[name] = v; }, { then: (ok: (v: unknown) => void) => ok(all[name]) }) });
  Object.defineProperties(app, {
    db: { value: db }, settings: { value: { core: { keys } } },
    modules: { value: { linked: (name?: string) => name ? true : plugins.map((plugin) => ({ plugin })) } },
  });
  return app;
}
const signal = new AbortController().signal;
const orgFetch = globalThis.fetch;
let proxy: App, site: App, key: string, id: number;
// deno-lint-ignore no-explicit-any
const post = async (path: string, body: unknown, auth = key): Promise<{ status: number; data: any }> => {
  const res = await fetch(URL_ + "ai.proxy/" + path, { method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};

before(async () => {
  proxy = await fakeApp([{ aiAdapters: { fake: model }, aiCapabilities }], [aiDbSchema, schema]);
  site = await fakeApp([{ aiAdapters, aiCapabilities }], [aiDbSchema]);
  await proxy.db.table("ai_provider").insert({ name: "fake", type: "fake", endpoint: "" });
  for (const [name, capabilities] of Object.entries({ chat: ["text", "tools", "structured", "vision", "image", "speak", "transcribe"], jev: ["decide"], vec: ["embed"], dl: ["translate"] })) {
    const model_id = await proxy.db.table("ai_model").insert({ name });
    await proxy.db.table("ai_model_provider").insert({ model_id, provider_id: 1, ...name !== "vec" && { cost_input: 1, cost_output: 2 } });
    for (const capability of capabilities) await proxy.db.table("ai_model_capability").insert({ model_id, capability });
  }
  init(proxy, { signal });
  globalThis.fetch = (url, opts) => String(url).startsWith(URL_)
    ? proxy.fire("request-start", { request: new Request(url as string, opts), base: "/", peerAddr: "", time: 0 }).then(
      () => new Response("not taken", { status: 418 }), (out) => out.toResponse())
    : orgFetch(url, opts);
  key = await create(proxy, "sites");
  id = Number(await proxy.db.one`SELECT id FROM ai_proxy_client`);
  await connect(site, { url: URL_, key }, "farm");
});
after(async () => {
  globalThis.fetch = orgFetch;
  for (const app of [proxy, site]) await app.db.close();
});

test("ai.proxy: an app that has only the proxy uses ai as with any provider", async () => {
  const out = await ai.text(site, { messages: [
    { role: "system", content: "Be kind" },
    { role: "user", content: [{ type: "text", text: "Look" }, { type: "image", url: "data:image/png;base64,AA" }] },
    { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "add", args: { a: 2 }, extra_content: { sig: "x" } }] },
    { role: "tool", id: "c0", content: "3" },
    { role: "user", content: "use it" },
  ], tools: [{ name: "add", description: "Adds", parameters: { type: "object" } }], temperature: 0, maxTokens: 50 });
  assertEquals(out.toolCalls, [{ id: "c1", name: "add", args: { a: 1 }, extra_content: { sig: "s" } }]);
  const { messages, tools, maxTokens, temperature } = asked.at(-1);
  assertEquals(messages[1].content[1], { type: "image", url: "data:image/png;base64,AA" });
  assertEquals(messages[2].toolCalls, [{ id: "c0", name: "add", args: { a: 2 }, extra_content: { sig: "x" } }]);
  assertEquals(messages[3], { role: "tool", id: "c0", content: "3" });
  assertEquals([tools[0].name, maxTokens, temperature], ["add", 50, 0]);
  assertEquals((await ai.text(site, "long")).truncated, true);

  assertEquals(await ai.structured(site, { messages: [{ role: "user", content: "?" }], schema: { type: "object", title: "T" } }), { n: 1 });
  assertEquals(asked.at(-1).schema, { type: "object", title: "T" });
  const { nav, warm } = await ai.decide(site, { content: "a quiet farm", questions: { nav: { options: ["top", "side"] }, warm: { question: "Warm?" } } });
  assertEquals([nav.choice, nav.probabilities.side, warm.probabilities.yes], ["side", .8, .9]);
  assertEquals(await ai.image(site, { prompt: "x" }), ["data:image/png;base64,AAAA", "https://x.test/a.png"]);
  assertEquals(await ai.speak(site, { text: "x" }), "data:audio/wav;base64,AAAA");
  assertEquals((await ai.transcribe(site, { file: new File(["x"], "a.mp3") })).text, "a.mp3");
});

test("ai.proxy: streams text and tool calls; a failure before the first text keeps its status", async () => {
  const parts: string[] = [];
  const stream = (content: string) => ai.text(site, { messages: [{ role: "user", content }], onText: (d) => parts.push(d) });
  assertEquals([(await stream("hi")).text, parts], ["Hello", ["Hel", "lo"]]);
  assertEquals((await stream("use it")).toolCalls[0].args, { a: 1 });
  fail = "no such luck";
  try {
    const { status, data } = await post("chat/completions", { stream: true, messages: [{ role: "user", content: "x" }] });
    assertEquals(status, 424);
    assertStringIncludes(data.error.message, "no such luck");
    const e = await assertRejects(() => stream("x"), ai.AiError, "No model could answer");
    assertEquals(e.message.includes("luck"), false); // what the provider said is not for users
  } finally { fail = ""; }
  assertEquals((await stream("hi")).text, "Hello"); // the provider is not resting
});

test("ai.proxy: a client may say which model goes first, and change it", async () => {
  const model = () => site.db.one`SELECT mp.provider_model FROM ai_model_provider mp JOIN ai_provider p ON p.id = mp.provider_id WHERE p.name = 'qino'`;
  assertEquals(await model(), "qino");
  await connect(site, { url: URL_, key, model: "chat" }, "farm");
  assertEquals([await model(), (await ai.text(site, "hi")).model], ["chat", "qino"]);
  const { nav } = await ai.decide(site, { content: "x", questions: { nav: { options: ["top", "side"] } } });
  assertEquals(nav.choice, "side"); // it can't decide: another one does
  await connect(site, { url: URL_, key }, "farm");
  assertEquals(await model(), "qino");
});

test("ai.proxy: embeddings take a model that is here, no other", async () => {
  assertEquals((await post("embeddings", { model: "vec", input: ["ab", "c"] })).data.data.map((d: { embedding: number[] }) => d.embedding), [[2], [1]]);
  assertEquals((await post("embeddings", { model: "qino", input: "ab" })).status, 424);
});

test("ai.proxy: counts per user and month, at the model's prices", async () => {
  const mine = { url: URL_, key }, other = await userKey(key, "counted");
  const before = await users(mine);
  const { data } = await post("chat/completions", { messages: [{ role: "user", content: "hi" }] }, other);
  assertEquals([data.choices[0].message.content, data.usage.prompt_tokens, data.usage.completion_tokens], ["Hello", 1000, 500]);
  await post("embeddings", { model: "vec", input: "x" }, other);
  const now = await users(mine);
  assertEquals([now.users.counted.calls, now.users.counted.unpriced, now.users.counted.cost.toFixed(4)], [2, 0, "0.0020"]);
  assertEquals((now.cost - before.cost).toFixed(4), "0.0020");
  await Promise.all(Array.from({ length: 5 }, () => post("chat/completions", { messages: [{ role: "user", content: "hi" }] }, other)));
  assertEquals((await users(mine)).users.counted.calls, 7);
});

test("ai.proxy: a budget stops the user, the client's stops all", async () => {
  const mine = { url: URL_, key };
  assertEquals((await users(mine, { name: "farm", budget: 0 })).users.farm.budget, 0);
  await assertRejects(() => ai.text(site, "hi"), ai.AiError, "used up");
  const other = await userKey(key, "other"), hi = { messages: [{ role: "user", content: "hi" }] };
  assertEquals((await post("chat/completions", hi, other)).status, 200);
  await setBudgets(proxy, id, { budget: 0 });
  assertEquals((await post("chat/completions", hi, other)).status, 402);
  await setBudgets(proxy, id, { budget: 20, userBudget: 2 });
  assertEquals((await users(mine, { name: "farm", budget: null })).users.farm.budget, 2);
  for (const bad of [-1, "x", "", Infinity]) await assertRejects(() => setUserBudget(proxy, id, "farm", bad));
});

test("ai.proxy: translations go to what the proxy translates with, in DeepL's format", async () => {
  assertEquals(await ai.translate(site, { text: "Hallo", to: "en" }), "en::Hallo");
  assertEquals(await ai.translate(site, { text: ["a", "<b>b</b>"], to: "FR", format: "html" }), ["fr:html:a", "fr:html:<b>b</b>"]);
  assertEquals((await post("translate", { target_lang: "de" })).status, 400);
});

test("ai.proxy: only valid keys, and a user's key is no client's", async () => {
  const user = await userKey(key, "farm"), hi = { messages: [{ role: "user", content: "hi" }] };
  assertEquals((await post("users", { name: "farm", budget: 99 }, user)).status, 403);
  for (const bad of ["", "sites", "sites.x", "nobody.x", user.replace(".farm.", ".other."), user + "x"]) assertEquals((await post("chat/completions", hi, bad)).status, 401);
  assertEquals((await post("nothing", {})).status, 404);
  assertEquals((await post("chat/completions", { messages: [] })).status, 400);
  assertEquals((await post("systemone", { state: "x", questions: { a: { type: "score" } } })).status, 400);
  assertEquals((await fetch(URL_ + "other/path")).status, 418);
  const fresh = await renew(proxy, id);
  assertEquals([(await post("chat/completions", hi, user)).status, (await post("chat/completions", hi, fresh)).status], [401, 200]);
  await connect(site, { url: URL_, key: fresh }, "farm"); // again: takes over the new key, adds nothing
  assertEquals(await site.db.one`SELECT COUNT(*) FROM ai_provider`, 2);
  assertEquals((await post("chat/completions", hi, String(await site.settings.core.keys.qino))).status, 200);
  await proxy.db.table("ai_proxy_client").delete(id);
  assertEquals((await overview(proxy, id)).users, {}); // what its users used went with it
});

test("ai.proxy: reads the web for its clients, but not its own network", async () => {
  const mine = await create(proxy, "web"), get = (url: string, key = mine) => web({ url: URL_, key }, url);
  for (const url of ["http://127.0.0.1:1/", "http://169.254.169.254/", "file:///etc/passwd", "x"]) {
    const res = await get(url);
    assertEquals([url, res.status], [url, 400]);
    await res.body?.cancel();
  }
  assertEquals((await get("https://example.com/", "no-key")).status, 401);
});

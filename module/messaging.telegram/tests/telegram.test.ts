import { test } from "node:test";
import { Db, Output, unixTime } from "@qino/qino";
import { assert, assertEquals, fakeT, messagingDbSchema as messageSchema, testContext } from "@qino/qino/tests";

import dbSchema from "../dbschema.json" with { type: "json" };
import { linkToken, readLinkToken } from "../lib/link.ts";
import { webhook } from "../lib/webhook.ts";
import { send } from "../mod.ts";
import { api } from "../plugin.ts";

import type { Ctx } from "@qino/qino";

const SECRET = "test-secret";

async function makeDb() {
  const db = new Db("sqlite::memory:");
  await db.migrate({ properties: { ...messageSchema.properties, ...dbSchema.properties } });
  await db.query`CREATE TABLE usr (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, given_name TEXT, family_name TEXT, organization TEXT, lang TEXT)`;
  await db.loadTables();
  await db.table("usr").insert({ username: "user@qino.test" });
  return db;
}

const makeApp = (db?: Db) => ({
  db,
  t: fakeT,
  settings: { "messaging.telegram": { botToken: "123456:test-token", webhookSecret: SECRET } },
  url: () => Promise.resolve("https://qino.test/"),
  modules: { linked: (name?: string) => name ? undefined : [] },
  fire: () => Promise.resolve({}),
  // deno-lint-ignore no-explicit-any
}) as any;

/** Collect every Bot API call and answer each with the next queued reply. */
function fakeTelegram(replies: unknown[] = []) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: String(input).split("/").pop()!, params: JSON.parse(String(init?.body ?? "{}")) });
    const reply = replies.shift() ?? { ok: true, result: {} };
    return Promise.resolve(Response.json(reply));
  };
  return { calls, restore: () => void (globalThis.fetch = original) };
}

const update = (db: Db, message: unknown, secret = SECRET) =>
  testContext({
    url: "http://qino.test/telegram/webhook",
    method: "POST",
    body: JSON.stringify({ message }),
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
    app: makeApp(db),
  });

/** The webhook always signals via a thrown `Output`; capture it. */
async function run(ctx: Ctx | Promise<Ctx>) {
  try {
    await webhook(await ctx);
  } catch (e) {
    if (e instanceof Output) return e.status;
    throw e;
  }
  throw new Error("expected an Output signal");
}

const startMessage = (payload: string, chatId = 555) =>
  ({ chat: { id: chatId, type: "private", username: "someone" }, text: `/start ${payload}` });

test("link token round-trips and rejects anything else", async () => {
  const app = makeApp();
  const token = await linkToken(app, 42);
  assert(/^[A-Za-z0-9_-]{1,64}$/.test(token), `payload not deep-link safe: ${token}`);
  assertEquals(await readLinkToken(app, token), 42);

  const [usr, exp, ...sig] = token.split("-");
  assertEquals(usr, "42");
  assertEquals(await readLinkToken(app, `43-${exp}-${sig.join("-")}`), undefined, "another user's id must not verify");
  assertEquals(await readLinkToken(app, `${usr}-${Number(exp) + 60}-${sig.join("-")}`), undefined, "extended expiry must not verify");
  assertEquals(await readLinkToken(app, `${usr}-${unixTime() - 1}-${sig.join("-")}`), undefined, "expired token");
  assertEquals(await readLinkToken(app, "hello"), undefined);

  const other = makeApp();
  other.settings["messaging.telegram"].botToken = "999:other-bot";
  assertEquals(await readLinkToken(other, token), undefined, "a token of another bot must not verify");
});

test("webhook only accepts POST carrying the secret", async () => {
  const db = await makeDb();
  const bot = fakeTelegram();
  try {
    assertEquals(await run(update(db, startMessage("x"), "wrong")), 403);
    assertEquals(await run(testContext({ url: "http://qino.test/telegram/webhook", app: makeApp(db) })), 405);
    assertEquals(bot.calls.length, 0);
  } finally {
    bot.restore();
  }
});

test("/start links the chat, links again, and /stop unlinks it", async () => {
  const db = await makeDb();
  const app = makeApp(db);
  const bot = fakeTelegram();
  try {
    assertEquals(await run(update(db, startMessage(await linkToken(app, 1)))), 200);
    const linked = await db.row`SELECT usr_id, chat_id, username FROM telegram_chat`;
    assertEquals([linked?.usr_id, Number(linked?.chat_id), linked?.username], [1, 555, "someone"]);

    // an expired link is answered, not stored
    await db.table("usr").insert({ username: "second@qino.test" });
    assertEquals(await run(update(db, startMessage("42-1-nope", 556))), 200);
    assertEquals((await db.query`SELECT id FROM telegram_chat`).length, 1);

    // the same chat linking to another account re-points the single row
    assertEquals(await run(update(db, startMessage(await linkToken(app, 2)))), 200);
    const rows = await db.query`SELECT usr_id FROM telegram_chat`;
    assertEquals(rows.length, 1);
    assertEquals(rows[0].usr_id, 2);

    assertEquals(await run(update(db, { chat: { id: 555, type: "private" }, text: "/stop" })), 200);
    assertEquals((await db.query`SELECT id FROM telegram_chat`).length, 0);
  } finally {
    bot.restore();
  }
});

test("a linked user's incoming Telegram message is journaled for the conversation", async () => {
  const db = await makeDb();
  await db.table("telegram_chat").insert({ usr_id: 1, chat_id: 555, created: unixTime() });
  const bot = fakeTelegram();
  try {
    assertEquals(await run(update(db, {
      message_id: 9,
      date: 123,
      chat: { id: 555, type: "private", username: "someone" },
      text: "Hello back",
    })), 200);
    const row = await db.row`
      SELECT m.channel, m.direction, m.text, m.data, m.spam, d.usr_id
      FROM message m JOIN message_delivery d ON d.message_id = m.id`;
    assertEquals([row?.channel, row?.direction, row?.usr_id], ["telegram", "in", 1]);
    assertEquals(row?.text, "Hello back");
    assertEquals(JSON.parse(String(row?.data)).messageId, 9);
    assertEquals(row?.spam, 0, "judged; without ai nothing speaks against it");

    // a stranger likewise
    assertEquals(await run(update(db, { chat: { id: 777, type: "private" }, text: "Buy now" })), 200);
    assertEquals(await db.one`SELECT spam FROM message ORDER BY id DESC LIMIT 1`, 0);
  } finally {
    bot.restore();
  }
});

test("send delivers, clears a stale error and drops a chat that blocked the bot", async () => {
  const db = await makeDb();
  const app = makeApp(db);
  await db.table("telegram_chat").insert({ usr_id: 1, chat_id: 555, created: unixTime(), error: "500: earlier" });
  const bot = fakeTelegram([{ ok: true, result: { message_id: 42 } }]);
  try {
    assertEquals(await send(app, { usr: 1 }, { text: "<b>hi</b>", format: "html" }), 1);
    assertEquals(bot.calls[0].method, "sendMessage");
    assertEquals(bot.calls[0].params, { text: "<b>hi</b>", parse_mode: "HTML", chat_id: 555 });
    // the counter is the chat's, so the chat is part of the name
    assertEquals((await db.row`SELECT external_id FROM message_delivery`)?.external_id, "555:42");
    assertEquals((await db.row`SELECT error FROM telegram_chat`)?.error, null);
  } finally {
    bot.restore();
  }

  const blocked = fakeTelegram([{ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }]);
  try {
    assertEquals(await send(app, { all: true }, { text: "hi" }), 0);
    assertEquals((await db.query`SELECT id FROM telegram_chat`).length, 0, "a blocked chat is removed");
  } finally {
    blocked.restore();
  }
});

test("chat arrays and user selectors add up without duplicate deliveries", async () => {
  const db = await makeDb();
  const app = makeApp(db);
  const table = db.table("telegram_chat");
  const target = await table.insert({ usr_id: 1, chat_id: 555, created: unixTime() });
  await table.insert({ usr_id: 1, chat_id: 556, created: unixTime() });
  await db.table("usr").insert({ username: "second@qino.test" });
  const outside = await table.insert({ usr_id: 2, chat_id: 557, created: unixTime() });
  const other = await table.insert({ usr_id: 2, chat_id: 558, created: unixTime() });
  const bot = fakeTelegram([
    { ok: true, result: {} },
    { ok: true, result: {} },
    { ok: true, result: {} },
    { ok: true, result: {} },
    { ok: false, error_code: 500, description: "Temporary failure" },
  ]);
  try {
    assertEquals(await send(app, { chat: Number(target) }, { text: "hi" }), 1);
    assertEquals(bot.calls.map((call) => call.params.chat_id), [555]);
    assertEquals(await send(app, { usr: 1, chat: [Number(outside), Number(other)] }, "combined"), 3);
    assertEquals(bot.calls.map((call) => call.params.chat_id), [555, 555, 556, 557, 558]);
    const rows = await db.query`SELECT address, error FROM message_delivery WHERE message_id = 2 ORDER BY address`;
    assertEquals(rows.map((row) => [row.address, row.error]), [
      ["555", null], ["556", null], ["557", null], ["558", "500: Temporary failure"],
    ]);
  } finally {
    bot.restore();
  }
});

// it receives sign-in codes, so an open session is not enough to change it
test("adding or removing one's own Telegram chat needs a fresh proof", () => {
  // deno-lint-ignore no-explicit-any
  assertEquals((api as any).link.post.requireStepUp, true);
  // deno-lint-ignore no-explicit-any
  assertEquals((api as any).link.delete.requireStepUp, true);
});

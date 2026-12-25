import { test } from "node:test";
import { Db } from "@qino/qino";
import { posts, ProviderError } from "@qino/qino/social";
import { assert, assertEquals, assertRejects, socialDbSchema } from "@qino/qino/tests";

import { receive, socialProvider } from "../mod.ts";

const TOKEN = "123456:test-token";
const CHANNEL = { id: -1001, type: "channel", title: "News", username: "qinonews" };

const makeApp = ({ targets, botToken }: { targets?: string; botToken?: string } = {}, db?: Db) => ({
  db,
  settings: { "social.telegram": { targets }, "messaging.telegram": { botToken } },
}) as never;

/** Collect every Bot API call and answer each with the next queued reply. */
function fakeTelegram(replies: unknown[] = []) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: String(input).split("/").pop()!, params: JSON.parse(String(init?.body ?? "{}")) });
    return Promise.resolve(Response.json(replies.shift() ?? { ok: true, result: {} }));
  };
  return { calls, restore: () => void (globalThis.fetch = original) };
}

test("social.telegram stays dormant without targets; a wrong setup is final, not retried", async () => {
  assertEquals(socialProvider.name, "telegram");
  assertEquals(await socialProvider.targets(makeApp()), []);
  await assertRejects(() => socialProvider.publish(makeApp(), "-1001", "", "k"), Error, "1–4096");
  const error = await assertRejects(() => socialProvider.publish(makeApp({ targets: "-1001" }), "-1001", "Hello", "k"), Error, "botToken");
  assert(!(error instanceof ProviderError));
});

test("social.telegram publishes only to configured targets", async () => {
  const telegram = fakeTelegram([{ ok: true, result: CHANNEL }]);
  try {
    const app = makeApp({ targets: "@qinonews", botToken: TOKEN });
    const error = await assertRejects(() => socialProvider.publish(app, "-2002", "Hello", "k"), Error, "unknown target");
    assert(!(error instanceof ProviderError));
    assertEquals(telegram.calls.map((c) => c.method), ["getChat"]);
  } finally {
    telegram.restore();
  }
});

test("social.telegram publishes although another @username cannot be reached", async () => {
  const telegram = fakeTelegram([{ ok: false, error_code: 400, description: "Bad Request: chat not found" }, { ok: true, result: CHANNEL }]);
  try {
    const app = makeApp({ targets: "@gone @qinonews", botToken: TOKEN });
    await socialProvider.publish(app, "-1001", "Hello", "k").catch(() => {}); // the fake sends no message back
    assertEquals(telegram.calls.map((c) => c.method), ["getChat", "getChat", "sendMessage"]);
  } finally {
    telegram.restore();
  }
});

test("social.telegram maps the sent message to a post and retries only 429 and 5xx", async () => {
  const telegram = fakeTelegram([
    { ok: true, result: { message_id: 5, date: 1787738400, text: "Hello", chat: CHANNEL, sender_chat: CHANNEL } },
    { ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 7 } },
    { ok: false, error_code: 400, description: "Bad Request: chat not found" },
  ]);
  const app = makeApp({ targets: "-1001", botToken: TOKEN });
  try {
    assertEquals(await socialProvider.publish(app, "-1001", "Hello", "k"), {
      target: "-1001",
      id: "5",
      parentId: undefined,
      own: true,
      text: "Hello",
      url: "https://t.me/qinonews/5",
      authorId: "-1001",
      authorName: "News",
      time: 1787738400,
    });
    assertEquals(telegram.calls[0].params, { chat_id: -1001, text: "Hello" });
    const busy = await assertRejects(() => socialProvider.publish(app, "-1001", "Hello", "k"), ProviderError);
    assertEquals(busy.retryAfter, 7);
    const refused = await assertRejects(() => socialProvider.publish(app, "-1001", "Hello", "k"), Error, "chat not found");
    assert(!(refused instanceof ProviderError));
  } finally {
    telegram.restore();
  }
});

test("social.telegram mirrors configured chats from the webhook without resolving targets", async () => {
  const db = new Db("sqlite::memory:");
  await db.migrate(socialDbSchema);
  await db.loadTables();
  db.schema = socialDbSchema;
  const telegram = fakeTelegram([{ ok: true, result: { id: 99, is_bot: true, username: "qinobot" } }]);
  const app = makeApp({ targets: "@QinoNews, -3003", botToken: TOKEN }, db);
  const group = { id: -3003, type: "supergroup", title: "Talk" };
  try {
    await receive(app, { channel_post: { message_id: 1, date: 1, text: "Post", chat: CHANNEL, sender_chat: CHANNEL } });
    await receive(app, { message: { message_id: 2, date: 2, text: "Reply", chat: group, from: { id: 7, first_name: "Ann" }, reply_to_message: { message_id: 1 } } });
    await receive(app, { message: { message_id: 3, date: 3, text: "Private", chat: { id: 7, type: "private" } } });
    await receive(app, { message: { message_id: 4, date: 4, text: "Elsewhere", chat: { id: -4004, type: "group" } } });
    assertEquals(telegram.calls.map((c) => c.method), ["getMe"]);
    assertEquals((await posts(app)).map((row) => [row.target, row.external_id, row.parent_id, Boolean(row.own), row.author_name]), [
      ["-3003", "2", "1", false, "Ann"],
      ["-1001", "1", null, true, "News"],
    ]);
  } finally {
    telegram.restore();
  }
});

import { errMsg, unixTime } from "@qino/qino";
import { ChannelError } from "@qino/qino/messaging";
import { bot, call } from "@qino/qino/messaging.telegram";
import { ingest, ProviderError } from "@qino/qino/social";

import type { App } from "@qino/qino";
import type { Post, Provider, Target } from "@qino/qino/social";

/** The ids and @usernames listed in the setting. */
async function listed(app: App) {
  const source = String(await app.settings["social.telegram"].targets ?? "");
  return [...new Set(source.split(/[\s,]+/).filter(Boolean))];
}

async function configured(app: App) {
  const ids = await listed(app);
  return (await Promise.all(ids.map((id) => call(app, "getChat", { chat_id: chatId(id) }).then(targetOf).catch((e) => {
    console.warn(`social.telegram: target ${id} failed —`, errMsg(e));
  })))).filter(target => target !== undefined);
}

/** Whether `target` is configured — ids match directly, only @usernames need a lookup. */
async function known(app: App, target: string) {
  const ids = await listed(app);
  if (ids.includes(target)) return true;
  const chats = await Promise.allSettled(ids.filter((id) => id.startsWith("@")).map((id) => call(app, "getChat", { chat_id: id })));
  if (chats.some((chat) => chat.status === "fulfilled" && String(chat.value.id) === target)) return true;
  const failed = chats.find((chat) => chat.status === "rejected");
  if (failed) throw failed.reason; // it may be the one
  return false;
}

const chatId = (id: string) => /^-?\d+$/.test(id) ? Number(id) : id;

// deno-lint-ignore no-explicit-any
function targetOf(chat: any) {
  return {
    id: String(chat.id),
    label: String(chat.title ?? (chat.username || chat.id)),
    ...(chat.username && { url: `https://t.me/${chat.username}` }),
  };
}

/** A Telegram update already authenticated by messaging.telegram's shared webhook. */
// deno-lint-ignore no-explicit-any
export async function receive(app: App, up: any): Promise<void> {
  const msg = up?.channel_post ?? up?.edited_channel_post ?? up?.message ?? up?.edited_message;
  if (!msg || msg.chat?.type === "private") return;
  // matched against the setting itself: a getChat per target would run on every webhook request
  const { chat } = msg;
  const name = chat.username && `@${chat.username}`.toLowerCase();
  if (!(await listed(app)).some((id) => id === String(chat.id) || id.toLowerCase() === name)) return;
  await ingest(app, "telegram", [postOf(targetOf(chat), msg, Number((await bot(app)).id))]);
}

// deno-lint-ignore no-explicit-any
function postOf(target: Omit<Target, "provider">, msg: any, botId?: number): Post {
  const sender = msg.sender_chat ?? msg.from ?? {};
  const own = botId == null || msg.chat?.type === "channel" || Number(sender.id) === Number(msg.chat?.id) || Number(sender.id) === botId;
  const id = String(msg.message_id);
  return {
    target: target.id,
    id,
    parentId: msg.reply_to_message?.message_id == null ? undefined : String(msg.reply_to_message.message_id),
    own,
    text: String(msg.text ?? msg.caption ?? ""),
    url: target.url ? `${target.url}/${id}` : undefined,
    authorId: sender.id == null ? undefined : String(sender.id),
    authorName: String(sender.title ?? sender.username ?? [sender.first_name, sender.last_name].filter(Boolean).join(" ")) || undefined,
    time: Number(msg.date) || unixTime(),
  };
}

/** Telegram failures as social expects them, like `fetchJson`: a failed connection, 429 or 5xx is a
 *  ProviderError to retry; a missing token or any other refusal is final. */
const retryable = <T>(job: Promise<T>) => job.catch((e) => {
  const status = Number((e as { status?: number }).status);
  if (e instanceof ChannelError || status && status < 500 && status !== 429) throw e;
  throw new ProviderError(`social.telegram: ${errMsg(e)}`, Number((e as { retryAfter?: number }).retryAfter) || undefined);
});

export const socialProvider: Provider = {
  name: "telegram",
  targets: configured,
  async publish(app, target, text) {
    if (!text || text.length > 4096) throw new Error("social.telegram: text must contain 1–4096 characters");
    if (!await retryable(known(app, target))) throw new Error(`social.telegram: unknown target ${target}`);
    const msg = await retryable(call(app, "sendMessage", { chat_id: chatId(target), text }));
    return postOf(targetOf({ ...msg.chat, id: target }), msg);
  },
};

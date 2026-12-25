import { fetchJson } from "@qino/qino/social";

import { postOf } from "./lib/status.ts";

import type { App } from "@qino/qino";
import type { Provider } from "@qino/qino/social";

// deno-lint-ignore no-explicit-any
type Account = any;
const ACCOUNT = "/api/v1/accounts/verify_credentials";

async function config(app: App) {
  const settings = app.settings["social.mastodon"];
  const [url, token] = (await Promise.all([settings.url, settings.accessToken])).map((v) => String(v ?? "").trim());
  if (!url || !token) throw new Error("social.mastodon: configure url and accessToken");
  const base = new URL(url);
  if (base.protocol !== "https:") throw new Error("social.mastodon: url must use HTTPS");
  if (base.username || base.password) throw new Error("social.mastodon: url must not contain credentials");
  base.pathname = "/";
  base.search = base.hash = "";
  return { base, token };
}

const call = ({ base, token }: { base: URL; token: string }, path: string, init: RequestInit = {}) =>
  fetchJson("social.mastodon", new URL(path, base).href,
    { ...init, token, error: (data) => data.error_description ?? data.error });

const targetId = (account: Account) => String(account.uri ?? account.url ?? account.acct ?? account.id);

/** The account belonging to the configured Mastodon user token. */
async function targets(app: App) {
  const settings = app.settings["social.mastodon"];
  const [url, token] = (await Promise.all([settings.url, settings.accessToken])).map((v) => String(v ?? "").trim());
  if (!url && !token) return [];
  const cfg = await config(app), user = await call(cfg, ACCOUNT);
  return [{
    id: targetId(user),
    label: String(user.display_name || (user.acct ?? user.username ?? user.id)),
    url: String(user.url ?? cfg.base.origin),
  }];
}

async function account(app: App, target: string) {
  const cfg = await config(app), user = await call(cfg, ACCOUNT);
  if (target !== targetId(user)) throw new Error(`social.mastodon: unknown target ${target}`);
  return { cfg, user };
}

export const socialProvider: Provider = {
  name: "mastodon",
  targets,
  async publish(app, target, text, key) {
    if (!text) throw new Error("social.mastodon: text is empty");
    const { cfg, user } = await account(app, target);
    const body = new URLSearchParams({ status: text, visibility: "public" });
    const status = await call(cfg, "/api/v1/statuses", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "idempotency-key": key },
      body,
    });
    status.source ??= { text };
    return postOf(target, status, String(user.id));
  },
  async sync(app, target) {
    const { cfg, user } = await account(app, target);
    const [own, notifications] = await Promise.all([
      call(cfg, `/api/v1/accounts/${encodeURIComponent(user.id)}/statuses?limit=40&exclude_reblogs=true`),
      call(cfg, "/api/v1/notifications?types%5B%5D=mention&limit=40"),
    ]);
    const mentioned = notifications.map((notification: { status?: unknown }) => notification.status).filter(Boolean);
    return [...own, ...mentioned].map((status) => postOf(target, status, String(user.id)));
  },
};

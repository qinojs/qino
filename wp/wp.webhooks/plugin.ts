import { createHmac } from "node:crypto";
import { Access, s, unixTime } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

export { dbSchema };

const WATCHED_TABLES = new Set(["page", "form_entry", "usr", "shop_order"]);
const activeHooksCache = new WeakMap<App, Row[]>();

function isSafeWebhookUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

/** Compute HMAC-SHA256 signature header for a webhook payload. */
export function signPayload(secret: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

function matchesEvent(subscribed: string, event: string): boolean {
  const parts = subscribed.split(",").map((p) => p.trim()).filter(Boolean);
  return parts.includes("*") || parts.includes(event) || parts.some((p) => p.endsWith(".*") && event.startsWith(p.slice(0, -1)));
}

/** Deliver a single webhook in the background (never throws). */
export async function deliver(app: App, hook: Row, event: string, payload: unknown): Promise<{ status: number; error: string }> {
  const body = JSON.stringify({ event, timestamp: unixTime(), data: payload });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Qino-Event": event,
  };
  if (hook.secret) headers["X-Qino-Signature"] = signPayload(String(hook.secret), body);

  let status = 0;
  let error = "";
  const targetUrl = String(hook.url ?? "");
  if (!isSafeWebhookUrl(targetUrl)) {
    error = "Invalid webhook URL (must be http:// or https://)";
  } else {
    try {
      const res = await fetch(targetUrl, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(10_000),
      });
      status = res.status;
      if (!res.ok) error = `HTTP ${res.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300);
    }
  }

  const now = unixTime();
  await app.db.exec`UPDATE wp_webhook SET last_status = ${status}, last_error = ${error}, last_at = ${now} WHERE id = ${Number(hook.id)}`.catch(() => {});
  await app.db.exec`INSERT INTO wp_webhook_log (webhook_id, event, status, error, created) VALUES (${Number(hook.id)}, ${event}, ${status}, ${error}, ${now})`.catch(() => {});
  // Keep delivery log bounded to the latest 500 entries.
  app.db.exec`DELETE FROM wp_webhook_log WHERE id NOT IN (SELECT id FROM wp_webhook_log ORDER BY id DESC LIMIT 500)`.catch(() => {});
  return { status, error };
}

/** Dispatch an event to all matching active webhooks asynchronously. */
export function dispatch(app: App, event: string, payload: unknown): void {
  (async () => {
    let hooks = activeHooksCache.get(app);
    if (!hooks) {
      hooks = await app.db.query<Row>`SELECT * FROM wp_webhook WHERE active = ${true}`;
      activeHooksCache.set(app, hooks);
    }
    for (const hook of hooks) {
      if (matchesEvent(String(hook.events), event)) {
        deliver(app, hook, event, payload).catch(() => {});
      }
    }
  })().catch(() => {});
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const bind = (dbEvent: "table:insert-after" | "table:update-after" | "table:delete-after", verb: string) => {
    app.db.on(dbEvent, (e: { table: { name: string }; id: unknown; data?: Record<string, unknown> }) => {
      if (e.table.name === "wp_webhook") {
        activeHooksCache.delete(app);
        return;
      }
      if (!WATCHED_TABLES.has(e.table.name)) return;
      dispatch(app, `${e.table.name}.${verb}`, { id: e.id, table: e.table.name, data: e.data ?? {} });
    }, { signal });
  };
  bind("table:insert-after", "created");
  bind("table:update-after", "updated");
  bind("table:delete-after", "deleted");
}

export const api: ApiTree = {
  hooks: {
    get: {
      description: "List configured outgoing webhooks",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => ctx.app.db.query`SELECT * FROM wp_webhook ORDER BY id DESC`,
    },
    post: {
      description: "Create an outgoing webhook",
      access: Access.SUPERUSER,
      input: s.object({
        name: s.string(),
        url: s.string(),
        events: s.optional(s.string()),
        secret: s.optional(s.string()),
      }),
      execute: async ({ name, url, events, secret }: { name: string; url: string; events?: string; secret?: string }, ctx: Ctx) => {
        const cleanUrl = url.trim();
        if (!isSafeWebhookUrl(cleanUrl)) throw new Error("Webhook URL must start with http:// or https://");
        const id = await ctx.app.db.table("wp_webhook").insert({
          name: name.trim() || "Webhook",
          url: cleanUrl,
          events: (events ?? "*").trim() || "*",
          secret: (secret ?? "").trim(),
          active: true,
          last_status: 0,
          last_error: "",
          last_at: 0,
        });
        return { id };
      },
    },
    ":id": {
      paramSchema: s.number(),
      delete: {
        description: "Delete a webhook",
        access: Access.SUPERUSER,
        execute: async ({ id }: { id: number }, ctx: Ctx) => {
          await ctx.app.db.exec`DELETE FROM wp_webhook_log WHERE webhook_id = ${id}`;
          await ctx.app.db.exec`DELETE FROM wp_webhook WHERE id = ${id}`;
          return { ok: true };
        },
      },
      ping: {
        post: {
          description: "Send a test ping to a webhook",
          access: Access.SUPERUSER,
          execute: async ({ id }: { id: number }, ctx: Ctx) => {
            const hook = await ctx.app.db.row`SELECT * FROM wp_webhook WHERE id = ${id}`;
            if (!hook) return { ok: false, error: "Not found" };
            const res = await deliver(ctx.app, hook, "ping", { test: true });
            return { ok: !res.error, ...res };
          },
        },
      },
    },
  },
};

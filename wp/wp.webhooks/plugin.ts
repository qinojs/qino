import { Access, ApiError, s } from "@qino/qino";

import { deliver, isSafeWebhookUrl } from "./mod.ts";

import type { ApiTree, App, Ctx, Row } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

const WATCHED_TABLES = new Set(["page", "form_entry", "usr", "shop_order"]);
const SENSITIVE_KEY = /pw|pass|salt|token|secret|hash|session|api_?key/i;
const activeHooksCache = new WeakMap<App, Promise<Row[]>>();

/** Strip credentials/secrets from row payloads before sending them to external webhooks. */
export function sanitizeWebhookData(data?: Record<string, unknown>): Record<string, unknown> {
  if (!data) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (!SENSITIVE_KEY.test(k)) out[k] = v;
  }
  return out;
}

function matchesEvent(subscribed: string, event: string): boolean {
  return subscribed.split(",").some((raw) => {
    const p = raw.trim();
    return p === "*" || p === event || (p.endsWith(".*") && event.startsWith(p.slice(0, -1)));
  });
}

/** Dispatch an event to all matching active webhooks asynchronously. */
function dispatch(app: App, event: string, payload: unknown): void {
  (async () => {
    const hooks = await activeHooksCache.getOrInsertComputed(app, () =>
      app.db.query`SELECT * FROM wp_webhook WHERE active = ${true}`.catch((e) => { activeHooksCache.delete(app); throw e; }));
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
      dispatch(app, `${e.table.name}.${verb}`, { id: e.id, table: e.table.name, data: sanitizeWebhookData(e.data) });
    }, { signal });
  };
  bind("table:insert-after", "created");
  bind("table:update-after", "updated");
  bind("table:delete-after", "deleted");
}

export const api: ApiTree = {
  hooks: {
    get: {
      description: "List configured outgoing webhooks, without their secrets",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => ctx.app.db.query`SELECT id, name, url, events, active, last_status, last_error, last_at FROM wp_webhook ORDER BY id DESC`,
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
        if (!isSafeWebhookUrl(cleanUrl)) throw new ApiError(422, "Webhook URL must start with http:// or https://");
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
          await ctx.app.db.table("wp_webhook").delete(id); // cascades to wp_webhook_log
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

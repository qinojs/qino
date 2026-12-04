import { createHmac } from "node:crypto";
import { unixTime } from "@qino/qino";

import type { App, Row } from "@qino/qino";

export function isSafeWebhookUrl(raw: string): boolean {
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

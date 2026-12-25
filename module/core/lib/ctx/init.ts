import { md5, tokenDigest, uid } from "../crypto.ts";
import { header, cookiePrefix, unixTime } from "../util.ts";
import { loginFromRequest, logout } from "../auth/login.ts";

import type { Ctx } from "./Ctx.ts";
import type { Client, Usr } from "../rows.ts";

/** Per-request boot: client cookie, auth, session, settings, language, access log. */
export async function initRequest(ctx: Ctx): Promise<void> {
  await ctx.app.fire("authenticate", { ctx }); // tokens first: a Bearer beats a cookie
  [ctx.sess] = await Promise.all([ctx.sess ?? ctx.app.sessions.loadFromRequest(ctx), initClient(ctx)]);
  if (!ctx.statelessAuth) await loginFromRequest(ctx);
  if (ctx.userId) {
    const usr = await ctx.app.db.table("usr").get<Usr>(ctx.user); // one SELECT, then ctx.user is synchronous
    // a session outlives a deactivated or deleted user; tokens check that themselves
    if (!ctx.statelessAuth && !usr?.active) await logout(ctx);
  }
  ctx.sess.touch(ctx.userId);
  ctx.initSettings();
  ctx.app.languages.initCtx(ctx);
  initLog(ctx);
}

async function initClient(ctx: Ctx) {
  if (ctx.client) return;
  const { req } = ctx, secure = req.url.protocol === "https:", clients = ctx.app.db.table("client");
  const cid = req.cookies[cookiePrefix(secure, req.appUrl) + "cid"];
  const client = cid && await clients.rowBy<Client>("hash", tokenDigest(cid)); // SELECT *, so ctx.client is loaded
  if (client) { ctx.client = client; return; }
  const hash = uid();
  ctx.res.headers.append(...header.setCookie("cid", hash, { path: req.appUrl, secure, maxAge: 5 * 365 * 24 * 60 * 60 }));
  ctx.client = (await clients.add<Client>({ hash: tokenDigest(hash) }))!;
}

function initLog(ctx: Ctx) {

  const db = ctx.app.db;

  const data = {
    time: unixTime(),
    sess_id: ctx.sess.id,
    client_id: ctx.clientId,
    post: redactBody(ctx.req.body, ctx.req.url.pathname),
  };

  // id of the row with that value, inserted on first sight. rowBy caches the row, so repeats cost
  // nothing. A parallel request may have inserted it: then read that row.
  const dictId = async (name: string, field: string, value: string, rest?: Record<string, unknown>) => {
    const table = db.table(name);
    const find = () => table.rowBy(field, value);
    return String(await find() ?? await table.insert({ [field]: value, ...rest }).catch(find));
  };

  const urlIdOf = (url: string) => dictId("log_url", "hash", url ? md5(url) : EMPTY_URL, { url });

  // Runs in the background; ctx.logId is awaited only when needed. Must run as one unit, or its
  // last step could wait behind a transaction that waits for it.
  ctx.logId = db.unit(async () => {
    try {
      const url = redactQuery(ctx.req.url.href);
      const referer = redactQuery(ctx.req.header("referer") ?? "");
      const ip = ctx.req.clientIp;
      const ua = ctx.req.header("user-agent") ?? "";

      const urlId = urlIdOf(url);
      const [url_id, referer_id, ip_id, user_agent_id] = await Promise.all([
        urlId,
        referer === url ? urlId : urlIdOf(referer), // reuse, avoids a duplicate log_url row
        dictId("log_ip", "ip", ip),
        dictId("log_user_agent", "user_agent", ua),
      ]);

      const logId = await db.table("log").insert({ ...data, url_id, referer_id, ip_id, user_agent_id });
      return logId ? String(logId) : null;
    } catch (e) { console.error("log write error:", e); return null; }
  });

}

// exported for tests
export function redactBody(body: unknown, path = ""): string {
  if (body == null) return "";
  try { path = decodeURIComponent(path); } catch {}
  const pathSecret = SECRET.test(path);
  return clip(JSON.stringify(body, function (k, v) {
    if (!k) return pathSecret && (typeof v !== "object" || Array.isArray(v)) ? mask(v) : v;
    if (SECRET.test(k) || (k === "value" && (pathSecret || ["name", "field", "key", "set"].some((f) => typeof this[f] === "string" && SECRET.test(this[f]))))) return mask(v);
    return typeof v === "string" ? clip(v, 1000) : v;
  }) ?? "", 10000);
}

// exported for tests
export function redactQuery(href: string): string {
  const q = href.indexOf("?");
  if (q < 0 || !SECRET.test(href.slice(q))) return href;
  const url = URL.parse(href);
  if (!url) return href;
  for (const [k, v] of [...url.searchParams]) if (SECRET.test(k)) url.searchParams.set(k, mask(v));
  return url.href;
}

/** Secret keys in body and query. `sig`/`code`/`state` only as whole words (not `design`,
 *  `postcode`). Tested on the raw query first, so most requests never parse the URL. */
const SECRET = /pw|pass|token|secret|key|auth|\b(sig|code|state)\b/i;

const EMPTY_URL = md5(""); // most requests have no referer

/** Shorten long values (data: URI, base64), so the row doesn't overflow. */
const clip = (s: string, max: number) => s.length > max ? `${s.slice(0, max)}…(${s.length})` : s;

/** Enough to recognize a value across log lines, not enough to reuse it. */
const mask = (v: unknown) => typeof v === "string" && v.length > 16 ? clip(v, 6) : "-----";

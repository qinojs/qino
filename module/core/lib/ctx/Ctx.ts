import { AsyncLocalStorage } from "node:async_hooks";
import * as nodePath from "node:path";

import { keyed, tokenDigest, uid } from "../crypto.ts";
import { fs } from "../fs.ts";
import { Res } from "./Res.ts";
import { userSettingsItem, sessSettingsItem } from "./contextSettings.ts";
import { Req } from "./Req.ts";

import type { Item, ItemProxy } from "../../deps.ts";
import type { App } from "../App.ts";
import type { LoginError } from "../auth/login.ts";
import type { Client, Usr } from "../rows.ts";
import type { Session } from "../SessionManager.ts";

export class Ctx {
  app!: App;
  req!: Req;
  sess: Session = null!;
  clientId: string | null = null;
  logId: Promise<string | null> = Promise.resolve(null);
  loginError?: LoginError;
  loginRetryAfter?: number; // seconds to wait after a `throttled` login
  // deno-lint-ignore no-explicit-any
  state: Record<string, any> = {};
  lang = "en";
  langUsr = "en";
  dev = false;

  res: Res = new Res();

  // built on first access, for the user or session at that time
  #settingsRoot?: Item;
  get settings(): ItemProxy {
    return (this.#settingsRoot ??= this.user
      ? userSettingsItem(this.user, this.app.ctxSettingsSchema)
      : sessSettingsItem(this.sess, this.app.ctxSettingsSchema)).proxy;
  }
  /** After user or session change: drops the built settings and derives `dev` anew. */
  initSettings(): void {
    this.#settingsRoot = undefined;
    this.dev = this.app.dev || (!!this.user?.superuser && !!this.settings.core.dev());
  }

  #authUserId = 0;
  /** A token (API key, …) names its user and the actor acting for them (`api_key:12`). The actor
   *  becomes the request's client and session, identified by a secret hash that never leaves the
   *  server. */
  async authenticate(userId: number, actor: string): Promise<void> {
    this.#authUserId = userId;
    const hash = await keyed(this.app, ["core.device", String(userId), actor], 22); // "core.device": the key existing hashes were made with
    const clients = this.app.db.table("client"), stored = tokenDigest(hash);
    const find = () => clients.rowBy("hash", stored);
    // a parallel request may have inserted it: then read that row
    this.clientId = String(await find() ?? await clients.add({ hash: stored }).catch(find));
    this.sess = await this.app.sessions.load(hash, true);
  }
  /** True if a non-cookie token (API key, …) identifies this request. */
  get statelessAuth(): boolean { return this.#authUserId !== 0; }

  get userId(): number {
    return this.#authUserId || Number(this.sess.data.core.userId() || 0);
  }
  // held here: the row identity map keeps only weak references, and a collected row comes back unloaded
  #user: Usr | null = null;
  /** The signed-in user, loaded in initRequest — columns are read synchronously. */
  get user(): Usr | null {
    const id = this.userId;
    return id ? (this.#user = this.app.db.table("usr").row<Usr>(id)) : null;
  }
  get client(): Client {
    if (!this.clientId) throw new Error("No client id");
    return this.app.db.table("client").row<Client>(this.clientId);
  }
  /** CSRF/form token, not the session cookie token (`ctx.sess.token`). */
  get csrfToken(): string {
    const token = this.sess.data.core.csrfToken;
    if (!token()) token(uid(11));
    return token()!;
  }

  urlToLocalPath(url: string): string | null {
    return urlToLocalPath(url, this.req.appUrl, this.app);
  }

  static async create(app: App, request: Request, opt: { appUrl: string; peerAddr?: string; time?: number; url?: URL }): Promise<Ctx> {
    const req = await Req.create(request, {
      ...opt,
      maxSize: request.body ? await app.settings.core.uploadMaxFileSize as number | undefined : undefined,
      assetRev: app.assetRev,
      trustedProxyHops: app.trustedProxyHops,
    });
    const ctx = new Ctx();
    ctx.req = req;
    ctx.app = app;
    return ctx;
  }
}

/** Map a request URL to a local file (module/data pub dirs); null if not a static path. */
export function urlToLocalPath(url: string | URL, appUrl: string, app: App): string | null {
  try {
    const u = typeof url === "string" ? new URL(url) : url;
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.pathname.startsWith(appUrl)) return null;
    const path = u.pathname.slice(appUrl.length);
    return appRequestPathToLocalPath(path.includes("%") ? decodeURIComponent(path) : path, app);
  } catch { /* not a URL */ }
  return null;
}

function appRequestPathToLocalPath(appRequestPath: string, app: App) {
  const match = appRequestPath.match(/^([md])(?:\.\w+)?\/([^/]+)\/pub\/(.*)/);
  if (!match) return null;
  const [, kind, name, file] = match;
  // the module/data segment must be a plain name, never "."/".."
  if (name === "." || name === "..") return null;
  if (kind === "m") {
    // Not registered yet: its mirror is where import() put it (same layout as Module.pubDir).
    return pubPath(app.modules.get(name)?.pubDir ?? `${app.dir}cache/${name}/remote/pub`, file);
  }
  return pubPath(`${app.dir}data/${name}/pub`, file);
}

function pubPath(root: string, file: string) {
  if (!file || file.includes("\0")) return null;
  const pub = nodePath.resolve(root), target = nodePath.resolve(pub, file);
  const rel = nodePath.relative(pub, target);
  return rel && rel !== ".." && !rel.startsWith(".." + nodePath.sep) ? target : null;
}

export const requestStorage = new AsyncLocalStorage<Ctx>();

// In dev, requests read files fresh; outside a request the default applies.
const ttl = fs.ttl;
fs.ttl = () => requestStorage.getStore()?.dev ? 0 : ttl();

export function getCtx(): Ctx {
  const ctx = requestStorage.getStore();
  if (!ctx) throw new Error("getCtx() called outside of request context");
  return ctx;
}

import { bildJsonItem, sql } from "../deps.ts";
import { tokenDigest, uid } from "./crypto.ts";
import { header, cookiePrefix, unixTime } from "./util.ts";

import type { ItemProxy } from "../deps.ts";
import type { Ctx } from "./ctx/Ctx.ts";
import type { Db } from "./db/Db.ts";
import type { App } from "./App.ts";

const EMPTY_SESSION = "{}";
const COOKIE_NAME = "qinoSess";
const TOUCH_INTERVAL = 10; // seconds — `access` means "last online", not an exact time
const DEFAULT_MAX_IDLE = 30 * 24 * 60 * 60; // seconds a session lives without a request
const MAX_CACHED = 1000; // sessions kept in memory, least recently used go first

/** A session: token/id, trusted reactive data, and its own touch timer. */
export class Session {
  #db: Db;
  #touchTimer?: ReturnType<typeof setTimeout>;
  token: string;
  id: string;
  data: ItemProxy;
  /** The row's `settings` json, loaded with the session — `ctx.settings` reads it from here. */
  settings: string | null = null;
  /** Row state as loaded, so `touch()` knows whether a write is needed. */
  access = 0;
  usrId = 0;
  /** The browser has not been sent this token yet. */
  isNew: boolean;

  constructor(db: Db, id: string | number, token: string, data: string | null, isNew: boolean) {
    this.#db = db;
    this.id = String(id);
    this.token = token;
    this.isNew = isNew;
    this.data = bildJsonItem(data || EMPTY_SESSION, async (json: string) => {
      await this.#db.table("sess").update(this.id, { data: json });
    }, { debounce: 0 }).proxy;
  }

  get db(): Db { return this.#db; }

  /** Write last access and user, at most once per interval. */
  touch(userId = 0): void {
    const time = unixTime();
    if (userId === this.usrId && time - this.access < TOUCH_INTERVAL) return;
    this.access = time;
    this.usrId = userId;
    clearTimeout(this.#touchTimer);
    this.#touchTimer = setTimeout(() => {
      this.#db.table("sess").update(this.id, { access: this.access, usr_id: this.usrId || null })
        .catch(e => console.error("session touch error:", e));
    }, 50);
  }
}

export class SessionManager {
  #db: Db;
  #app: App;
  // By token digest; promises, so parallel requests share one SELECT and one Session. No expiry:
  // like rows and settings, this expects one process per database.
  #cache = new Map<string, Promise<Session | null>>();

  constructor(app: App) {
    this.#app = app;
    this.#db = app.db;
  }

  /** Idle seconds after which a session is dropped; `settings.core.sess.maxIdle` overrides the default. */
  async maxIdle(): Promise<number> {
    return Number(await this.#app.settings.core.sess.maxIdle) || DEFAULT_MAX_IDLE;
  }

  loadFromRequest({ req }: Ctx): Promise<Session> {
    return this.load(req.cookies[cookiePrefix(req.url.protocol === "https:", req.appUrl) + COOKIE_NAME]);
  }

  /** A `pinned` session never expires; if missing, it is recreated with the same token. */
  async load(token?: string, pinned = false): Promise<Session> {
    if (!token) return this.#create();
    const digest = tokenDigest(token), idleBefore = unixTime() - await this.maxIdle();
    const found = this.#cache.get(digest) ?? this.#find(digest, token);
    this.#cache.delete(digest); // re-inserted as the most recently used
    this.#cache.set(digest, found);
    if (this.#cache.size > MAX_CACHED) this.#cache.delete(this.#cache.keys().next().value!);
    const sess = await found.catch((e) => { this.#cache.delete(digest); throw e; });
    if (sess && (pinned || sess.access >= idleBefore)) return sess;
    this.#cache.delete(digest);
    // a parallel request inserted it: read that row
    return pinned ? this.#create(token).catch(() => this.load(token)) : this.#create();
  }

  async #find(digest: string, token: string) {
    const row = await this.#db.row`SELECT id, data, settings, access, usr_id FROM sess WHERE token = ${digest}`;
    if (!row) return null;
    const sess = new Session(this.#db, row.id, token, row.data, false);
    sess.settings = row.settings;
    sess.access = Number(row.access) || 0; // unreadable access = expired
    sess.usrId = Number(row.usr_id) || 0;
    return sess;
  }

  async regenerateId(oldSessionToken: string): Promise<Session> {
    const oldDigest = oldSessionToken ? tokenDigest(oldSessionToken) : "";
    const row = oldDigest ? await this.#db.row`SELECT id, settings FROM sess WHERE token = ${oldDigest}` : null;
    if (!row) return this.#create();
    const token = uid();
    const time = unixTime();
    await this.#db.table("sess").update(row.id, { token: tokenDigest(token), data: EMPTY_SESSION, access: time });
    this.#cache.delete(oldDigest);
    const sess = new Session(this.#db, row.id, token, EMPTY_SESSION, true);
    sess.settings = row.settings; // settings stay, only identity and data are rotated
    sess.access = time;
    return sess;
  }

  /** End a user's sessions: all, or those of the given ids. */
  async revoke(usrId: number, ids?: number[]): Promise<void> {
    await this.#db.exec`DELETE FROM sess WHERE usr_id = ${usrId} ${ids ? sql`AND ${sql.in("id", ids)}` : sql``}`;
    this.clear();
  }

  /** Forget the sessions in memory — after `sess` rows were changed directly. */
  clear(): void { this.#cache.clear(); }

  /** Send the cookie if the session was created or rotated in this request. Idempotent, so
   *  `login()` and the request path can both call it. */
  setCookieIfNew(ctx: Ctx): void {
    if (!ctx.sess.isNew || ctx.statelessAuth) return;
    ctx.sess.isNew = false;
    const secure = ctx.req.url.protocol === "https:";
    ctx.res.headers.append(...header.setCookie(COOKIE_NAME, ctx.sess.token, { path: ctx.req.appUrl, secure }));
  }

  async #create(token = uid()) {
    const time = unixTime();
    const id = await this.#db.table("sess").insert({ token: tokenDigest(token), time, access: time, data: EMPTY_SESSION });
    if (!id) throw new Error("Could not create session");
    const sess = new Session(this.#db, id, token, EMPTY_SESSION, true);
    sess.access = time;
    return sess;
  }
}

import { bildJsonItem } from "../deps.ts";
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
  isNew: boolean;
  cookieSent = false;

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
    const row = token
      ? await this.#db.row`SELECT id, data, settings, access, usr_id FROM sess WHERE token = ${tokenDigest(token)}`
      : null;
    const access = Number(row?.access) || 0;
    // unreadable access = expired
    if (!row || !pinned && unixTime() - access > await this.maxIdle()) {
      // a parallel request inserted it: read that row
      return pinned ? this.#create(token).catch(() => this.load(token)) : this.#create();
    }
    const sess = new Session(this.#db, row.id, token!, row.data, false);
    sess.settings = row.settings;
    sess.access = access;
    sess.usrId = Number(row.usr_id) || 0;
    return sess;
  }

  async regenerateId(oldSessionToken: string): Promise<Session> {
    const row = oldSessionToken ? await this.#db.row`SELECT id, settings FROM sess WHERE token = ${tokenDigest(oldSessionToken)}` : null;
    if (!row) return this.#create();
    const token = uid();
    const time = unixTime();
    await this.#db.table("sess").update(row.id, { token: tokenDigest(token), data: EMPTY_SESSION, access: time });
    const sess = new Session(this.#db, row.id, token, EMPTY_SESSION, true);
    sess.settings = row.settings; // settings stay, only identity and data are rotated
    sess.access = time;
    return sess;
  }

  /** Send the cookie if the session was created or rotated in this request. Idempotent, so
   *  `login()` and the request path can both call it. */
  setCookieIfNew(ctx: Ctx): void {
    if (!ctx.sess.isNew || ctx.sess.cookieSent || ctx.statelessAuth) return;
    ctx.sess.cookieSent = true;
    const secure = ctx.req.url.protocol === "https:";
    ctx.res.headers.append(...header.setCookie(COOKIE_NAME, ctx.sess.token, { path: ctx.req.appUrl, secure }));
  }

  async #create(token = uid()) {
    const time = unixTime();
    const id = await this.#db.table('sess').insert({ token: tokenDigest(token), time, access: time, data: EMPTY_SESSION });
    if (!id) throw new Error("Could not create session");
    const sess = new Session(this.#db, id, token, EMPTY_SESSION, true);
    sess.access = time;
    return sess;
  }
}

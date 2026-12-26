import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import process from "node:process";
import { App, Db, randB64, sql, sys } from "@qino/qino";

import { dropCache, Intake, limitFiles, MB, Usage } from "./limits.ts";
import { AI_PARTS, editFirst, enter, isTheme, keepOut, PARTS, settle } from "./owner.ts";
import { listen } from "./socket.ts";

import type { Server } from "node:net";
import type { Readable } from "node:stream";
import type { Proxy } from "@qino/qino/ai.proxy";

/** Sends the mails of all sites; `send` gets a message as @upyo/core builds it. */
type Mail = {
  address: string;
  send(message: unknown, site: string): Promise<{ successful?: boolean; messageId?: string; errorMessages?: string[] } | undefined>;
};

const DEFAULTS = {
  dir: "", // one folder per site; only this process may touch it
  url: "", // address of a site, * is its name: https://*.sites.example.com/
  starter: "starter.cms", // what a new site starts with; has to build on starter.cms
  stores: [] as (string | URL)[], // beside qino's own
  trustedProxyHops: 0,
  idle: 600, // seconds without requests until a site sleeps
  awake: 100, // sites awake at once
  max: 1000, // sites that may exist
  mb: 250, // storage of a site: database and files, not what is derived from them
  uploadMb: 20,
  mails: 30, // a day and site
  mail: undefined as Mail | undefined, // none: the sites send no mail
  ai: undefined as Proxy | undefined, // where the sites get their AI, each on a budget kept there; none: no AI
  texts: {
    none: "There is no such website.",
    locked: "This website is locked.",
    down: "This website is not available at the moment.",
    full: "The storage of this website is full.",
    busy: "Too much is being uploaded at the moment. Please try again.",
  },
};

/** Kept as site.json; `mb` and `mails` only where they differ from the pool's. `fresh` until the first
 *  start made the owner's account. */
type Info = { title: string; email: string; lang: string; created: number; fresh?: boolean; locked?: boolean; mb?: number; mails?: number };
type Awake = { app: Promise<App>; busy: number; used: number; failed?: boolean };
type Args = Record<string, unknown>;

const DB = "site.sqlite", INFO = "site.json";
const DELETED = ".deleted/", DRAFT = ".new-", SHARED = ".uncdn/";
const RETRY = 30_000; // a site that failed to start is left alone this long
const TICK = 30_000;
const BODIES = 60 * MB; // read at once, all sites together
const ENTER = "sites_enter", ENTER_TTL = 10 * 60_000;

const ROOT = new URL("../../", import.meta.resolve("@qino/qino")).href;
/** Stands for `ROOT` in a packed site. */
const PACKED = "file:///qino/";

/** A DNS label, 3 to 40 characters. Also the folder name, so nothing else may pass. */
export const isName = (name: string): boolean => /^[a-z0-9](?:[a-z0-9]|-(?!-)){1,38}[a-z0-9]$/.test(name);

const exists = (path: string) => stat(path).then(() => true, () => false);
const text = (message: string, status: number) =>
  new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

/**
 * Many sites in one process. A site starts with its first request and sleeps when nobody visits it, so
 * memory follows the visited sites, not the existing ones. Run it apart from the app that manages it.
 */
export class Pool {
  #cfg: typeof DEFAULTS;
  #before: string;
  #after: string;
  #sites: Promise<Map<string, Info>>;
  #awake = new Map<string, Awake>();
  #stopping = new Map<string, Promise<void>>();
  #held = new Set<string>(); // being locked or removed
  #usage = new Map<string, Usage>();
  #intake = new Intake(BODIES);
  #spare?: Promise<string | undefined>; // the folder of a site built ahead, without an owner
  #tick?: ReturnType<typeof setInterval>;
  #keys = new Map<string, { name: string; expires: number; superuser: boolean }>(); // of `enter`

  constructor(config: Partial<typeof DEFAULTS> & { dir: string; url: string }) {
    const slash = (s: string) => s.replace(/\/?$/, "/");
    this.#cfg = { ...DEFAULTS, ...config, dir: slash(config.dir), url: slash(config.url), texts: { ...DEFAULTS.texts, ...config.texts } };
    [this.#before, this.#after] = new URL(this.url("x--x")).hostname.split("x--x");
    this.#sites = this.#load();
    this.#sites.catch(() => {}); // whoever needs them gets the error
  }

  url(name: string): string { return this.#cfg.url.replace("*", name); }

  /** The name a host stands for. */
  #nameOf(host: string) {
    if (host.startsWith(this.#before) && host.endsWith(this.#after)) return host.slice(this.#before.length, host.length - this.#after.length);
  }

  async #load() {
    const { dir } = this.#cfg;
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const entries = await readdir(dir);
    await Promise.all(entries.filter((e) => e.startsWith(DRAFT)).map((e) => rm(dir + e, { recursive: true, force: true })));
    const infos = await Promise.all(entries.filter(isName).map(async (name) => {
      try { return [[name, JSON.parse(await readFile(`${dir}${name}/${INFO}`, "utf8"))] as [string, Info]]; }
      catch (e) { console.error(`[${name}] left out:`, e); return []; } // one damaged site must not take all down
    }));
    return new Map(infos.flat());
  }

  async #get(name: unknown) {
    const info = (await this.#sites).get(String(name));
    if (!info) throw new Error(`There is no site "${name}"`);
    return { name: String(name), info, dir: `${this.#cfg.dir}${name}/` };
  }

  #used(name: string) { return this.#usage.getOrInsertComputed(name, () => new Usage()); }

  // ─── Requests ───────────────────────────────────────────────────────────────

  /** Entry point: `sys.serve({}, pool.fetch)`. */
  get fetch(): (req: Request, info?: { remoteAddr?: { hostname?: string } }) => Promise<Response> {
    return (req, info) => this.#handle(req, info?.remoteAddr?.hostname ?? "");
  }

  async #handle(req: Request, peer: string) {
    const { texts } = this.#cfg;
    const url = new URL(req.url), sites = await this.#sites;
    // Caddy asks before it gets a certificate (on_demand_tls); a proxied request has the site's host
    if (url.hostname === "127.0.0.1" && url.pathname === "/tls") {
      const info = sites.get(this.#nameOf(url.searchParams.get("domain") ?? "") ?? "");
      return text("", info && !info.locked ? 200 : 404);
    }
    const name = this.#nameOf(url.hostname), info = sites.get(name ?? "");
    if (!name || !info) return text(texts.none, 404);
    if (info.locked) return text(texts.locked, 403);
    if (this.#held.has(name)) return text(texts.down, 503);
    const site = this.#open(name, info);
    site.busy++;
    try {
      const app = await site.app.catch(() => {});
      if (!app) return text(texts.down, 503);
      // far beyond: the database grew, which no upload limit covers; visits alone make it grow too
      if ((this.#used(name).bytes ?? 0) > (req.body ? 2 : 4) * (info.mb ?? this.#cfg.mb) * MB) return text(texts.full, 507);
      const max = this.#cfg.uploadMb * MB; // more is refused unread
      const bytes = req.body ? Math.min(Number(req.headers.get("content-length") ?? max) || 0, max) : 0;
      return await this.#intake.run(name, bytes, () => app.handle(req, "/", peer)) ?? text(texts.busy, 503);
    } finally {
      site.busy--;
      site.used = Date.now();
    }
  }

  #open(name: string, info: Info) {
    const known = this.#awake.get(name);
    if (known) return known;
    const site: Awake = { app: this.#start(name, info), busy: 0, used: Date.now() };
    this.#awake.set(name, site);
    site.app.catch((e) => {
      console.error(`[${name}] does not start:`, e);
      site.failed = true;
      setTimeout(() => this.#awake.get(name) === site && this.#awake.delete(name), RETRY).unref();
    });
    return site;
  }

  async #start(name: string, info: Info) {
    await this.#stopping.get(name); // never two apps on one database
    const { uploadMb, texts } = this.#cfg;
    const dir = `${this.#cfg.dir}${name}/`, usage = this.#used(name);
    const app = await this.#app(dir);
    try {
      keepOut(app);
      editFirst(app);
      await app.settings.core.url(this.url(name));
      await app.settings.core.uploadMaxFileSize(uploadMb * MB);
      await this.#ai(app, name); // before the site is settled: its first design comes from the model
      if (info.fresh) {
        await settle(app, info);
        delete info.fresh;
        await save(dir, info);
      }
      await usage.measure(dir);
      limitFiles(app, usage, () => info.mb ?? this.#cfg.mb, texts.full);
      await this.#mail(app, name, info);
      app.on("route", ({ ctx }) => {
        const key = ctx.req.query[ENTER];
        if (!key) return;
        const known = this.#opens(key, name);
        return enter(ctx, known ? info.email : "", known?.superuser);
      });
      return app;
    } catch (e) {
      await stop(app);
      throw e;
    }
  }

  async #app(dir: string) {
    const { stores, starter, trustedProxyHops, ai } = this.#cfg;
    const app = new App({ dir, db: `sqlite:${dir}${DB}`, trustedProxyHops });
    try {
      // the same public files for all: fetched once, not by each new site while its owner waits
      await Promise.all([mkdir(dir + "cache", { recursive: true, mode: 0o700 }), mkdir(this.#cfg.dir + SHARED, { recursive: true, mode: 0o700 })]);
      await symlink("../../" + SHARED, dir + "cache/uncdn").catch(() => {}); // is there
      for (const store of [ROOT + "module/store.json", ...stores]) app.stores.add(store);
      const offers = await app.stores.offers();
      for (const module of [starter, ...PARTS, ...ai ? AI_PARTS : [], ...offers.keys().filter(isTheme)]) {
        const store = offers.get(module);
        if (!store) throw new Error(`No store offers "${module}"`);
        store.add(module);
      }
      await app.init();
      // what is added here would be missing where nobody adds it: in a pack
      for (const { name } of await app.db.query<{ name: string }>`SELECT name FROM module WHERE url IS NULL`) {
        const url = app.modules.get(name)?.source;
        if (url) await app.db.table("module").ensure({ name, url });
      }
      return app;
    } catch (e) {
      await stop(app);
      throw e;
    }
  }

  async #mail(app: App, name: string, info: Info) {
    const { mail } = this.#cfg;
    if (!app.modules.linked("messaging.email")) return;
    const { setTransport } = await import("@qino/qino/messaging.email");
    if (mail) await app.settings["messaging.email"].address(mail.address);
    setTransport(app, {
      send: (message) => {
        const max = info.mails ?? this.#cfg.mails;
        if (mail && this.#used(name).mail(max)) return mail.send(message, name);
        return Promise.resolve({ successful: false, errorMessages: [mail ? `Only ${max} mails a day` : "This server sends no mail"] });
      },
    });
  }

  async #ai(app: App, name: string) {
    const { ai } = this.#cfg;
    if (!ai) return;
    const { connect, web } = await import("@qino/qino/ai.proxy");
    await connect(app, ai, name);
    // a site may reach nothing itself: the owner's old website is read through the proxy
    (await import("@qino/qino/cms.layout.studio.1")).setReader(app, (url, signal) => web(ai, url, { user: name, signal }));
  }

  async #withoutAi(db: Db) {
    if (this.#cfg.ai) await (await import("@qino/qino/ai.proxy")).disconnect(db);
  }

  // ─── Sleep ──────────────────────────────────────────────────────────────────

  #sleep(name: string, site: Awake) {
    this.#awake.delete(name);
    const dir = `${this.#cfg.dir}${name}/`;
    const done = site.app.then(stop).then(() => dropCache(dir, this.#cfg.mb))
      .catch((e) => { if (!site.failed) console.error(`[${name}] does not stop:`, e); }).finally(() => this.#stopping.delete(name));
    this.#stopping.set(name, done);
    return done;
  }

  /** Runs `fn` while the site is stopped and stays so. */
  async #rested<T>(name: string, fn: () => Promise<T>) {
    if (this.#held.has(name)) throw new Error(`"${name}" is busy`);
    this.#held.add(name);
    try {
      const site = this.#awake.get(name);
      await (site ? this.#sleep(name, site) : this.#stopping.get(name));
      return await fn();
    } finally { this.#held.delete(name); }
  }

  /** Puts the idle sites to sleep, and the least used ones beyond `awake`; measures the others. */
  tidy(now: number = Date.now()): void {
    const resting = [...this.#awake].filter(([, s]) => !s.busy && !s.failed).sort(([, a], [, b]) => a.used - b.used);
    let over = this.#awake.size - this.#cfg.awake;
    for (const [name, site] of resting) if (over-- > 0 || now - site.used > this.#cfg.idle * 1000) this.#sleep(name, site);
    for (const name of this.#awake.keys()) {
      const dir = `${this.#cfg.dir}${name}/`;
      this.#used(name).measure(dir);
      dropCache(dir, this.#cfg.mb).catch((e) => console.error(`[${name}] cache:`, e));
    }
  }

  /** Stops every site. */
  async close(): Promise<void> {
    clearInterval(this.#tick);
    this.#tick = undefined;
    for (const [name, site] of this.#awake) this.#sleep(name, site);
    await Promise.all([this.#spare, ...this.#stopping.values()]);
  }

  // ─── Management ─────────────────────────────────────────────────────────────

  async list() {
    const { dir, mb, mails } = this.#cfg;
    const ai = this.#budgets().catch((e) => (console.error("AI proxy:", e), undefined)); // the list is there without it
    return Promise.all([...await this.#sites].sort(([a], [b]) => a < b ? -1 : 1).map(async ([name, info]) => {
      const site = this.#awake.get(name), usage = this.#used(name);
      const { title, email, created, fresh } = info;
      return {
        name, title, email, created,
        url: this.url(name),
        locked: !!info.locked,
        mb: info.mb ?? mb,
        mails: info.mails ?? mails,
        ai: await ai.then((all) => all && (all.users[name] ?? { budget: all.userBudget, calls: 0, unpriced: 0, cost: 0 })), // this month, in USD
        started: !fresh, // false: nobody has opened it yet
        bytes: usage.bytes ?? await usage.measure(dir + name),
        used: site?.used ?? (await stat(`${dir}${name}/${DB}`).catch(() => undefined))?.mtimeMs,
        state: !site ? "asleep" : site.failed ? "failed" : "awake",
      };
    }));
  }

  async #budgets(change?: { name: string; budget: number | null }) {
    const { ai } = this.#cfg;
    if (ai) return (await import("@qino/qino/ai.proxy")).users(ai, change);
    if (change) throw new Error("The sites have no AI");
  }

  /** Why there can be no new site of that name, if so. */
  async check({ name }: Args): Promise<"invalid" | "taken" | "full" | undefined> { return this.#no(await this.#sites, String(name)); }

  #no(sites: Map<string, Info>, name: string) {
    if (!isName(name)) return "invalid";
    if (sites.has(name)) return "taken";
    if (sites.size >= this.#cfg.max) return "full";
  }

  /** Builds the next site ahead: installing takes seconds, handing over a ready one does not. */
  async prepare(): Promise<void> {
    await this.#sites; // clears old drafts away
    await (this.#spare ??= this.#build());
  }

  async #build() {
    const draft = await mkdtemp(this.#cfg.dir + DRAFT);
    try {
      await stop(await this.#app(draft + "/"));
      return draft;
    } catch (e) {
      console.error("no site ahead:", e);
      await rm(draft, { recursive: true, force: true });
    }
  }

  #take() {
    const spare = this.#spare;
    this.#spare = undefined;
    return spare;
  }

  /** The folder appears complete or not at all. */
  async #add(name: string, info: Info, fill?: (draft: string) => Promise<void>) {
    const { dir } = this.#cfg, sites = await this.#sites;
    const no = this.#no(sites, name); // nothing awaited until the name is taken: two may ask at once
    if (no) throw new Error({ invalid: `"${name}" is no valid name`, taken: `"${name}" is taken`, full: "There is no room for another site" }[no]);
    sites.set(name, { ...info, locked: true });
    const draft = (!fill && await this.#take()) || await mkdtemp(dir + DRAFT);
    try {
      await fill?.(draft + "/");
      await save(draft, info);
      await rename(draft, dir + name);
      sites.set(name, info);
    } catch (e) {
      sites.delete(name);
      await rm(draft, { recursive: true, force: true });
      throw e;
    }
    return { name, url: this.url(name) };
  }

  /** A new site. Its owner has no password yet: `enter` lets them in. */
  async create({ name, title, email, lang }: Args): Promise<{ name: string; url: string }> {
    if (!title || !email) throw new Error("A site needs title and email");
    return this.#add(String(name), { title: String(title), email: String(email), lang: String(lang || "en"), created: Date.now(), fresh: true });
  }

  /** An address that signs the owner in, once and within ten minutes; with `superuser` the site's superuser, for
   *  the operator. The site starts already. */
  async enter({ name, superuser }: Args): Promise<string> {
    const site = await this.#get(name), now = Date.now();
    for (const [key, { expires }] of this.#keys) if (expires < now) this.#keys.delete(key);
    const key = randB64(32);
    this.#keys.set(key, { name: site.name, expires: now + ENTER_TTL, superuser: superuser === true });
    if (!site.info.locked && !this.#held.has(site.name)) this.#open(site.name, site.info);
    return `${this.url(site.name)}?${ENTER}=${key}`;
  }

  #opens(key: string, name: string) {
    const known = this.#keys.get(key);
    if (known?.name !== name) return;
    this.#keys.delete(key);
    return known.expires > Date.now() ? known : undefined;
  }

  /** A second site with the content and users of `name`. It sends no mails until it may (`set`): it
   *  has the contacts and the unsent mails of the first. */
  async copy({ name, to }: Args): Promise<{ name: string; url: string }> {
    const site = await this.#get(name);
    return this.#add(String(to), { ...site.info, created: Date.now(), mails: 0 }, async (draft) => {
      await clone(site.dir, draft, async (db) => {
        // links, sessions and remembered devices of the one must not open the other
        await this.#withoutAi(db);
        const tables = await db.listTables();
        for (const table of ["sess", "client_usr", "client", "ticket"]) if (tables.includes(table)) await db.exec`DELETE FROM ${sql.id(table)}`;
        await db.exec`DELETE FROM qg_setting WHERE ${sql.id("offset")} = '_secret'
          AND basis IN (SELECT id FROM qg_setting WHERE ${sql.id("offset")} = 'core')`;
      });
    });
  }

  /** `locked`, and the limits `mb`, `mails` and `ai` (USD a month, kept by the proxy); null is the default. */
  async set({ name, ...change }: Args): Promise<void> {
    const site = await this.#get(name);
    const next = { ...site.info };
    if ("locked" in change) next.locked = change.locked === true;
    for (const key of ["mb", "mails"] as const) {
      if (!(key in change)) continue;
      const value = change[key] == null ? undefined : Number(change[key]);
      if (value !== undefined && !(value >= 0)) throw new Error(`${key} is no number`);
      next[key] = value;
    }
    if ("ai" in change) await this.#budgets({ name: site.name, budget: change.ai as number | null });
    await save(site.dir, next);
    Object.assign(site.info, next); // a running site reads its limits here
    if (next.locked) await this.#rested(site.name, async () => {});
  }

  /** Takes the site off and keeps its folder in .deleted/. */
  async remove({ name }: Args): Promise<void> {
    const site = await this.#get(name), bin = this.#cfg.dir + DELETED;
    await this.#rested(site.name, async () => {
      await mkdir(bin, { recursive: true, mode: 0o700 });
      await rename(site.dir, `${bin}${site.name}-${Date.now()}`);
      (await this.#sites).delete(site.name);
      this.#usage.delete(site.name);
      // a later site of that name starts with the default
      if (this.#cfg.ai) this.#budgets({ name: site.name, budget: null }).catch((e) => console.error("AI proxy:", e));
    });
  }

  /** The site as a tar.gz, ready to run in a process of its own. Holds password hashes and secrets. */
  async pack({ name }: Args): Promise<Readable> {
    const site = await this.#get(name);
    const draft = await mkdtemp(this.#cfg.dir + DRAFT), clean = () => rm(draft, { recursive: true, force: true });
    try {
      const to = `${draft}/${site.name}/`;
      await mkdir(to);
      await clone(site.dir, to, async (db) => {
        await this.#withoutAi(db); // it would go on at the pool's expense
        await db.exec`UPDATE module SET url = ${PACKED} || substr(url, ${ROOT.length + 1}) WHERE url LIKE ${ROOT + "%"}`;
      });
      await writeFile(to + "server.ts", SERVER);
      const tar = spawn("tar", ["-cz", "-C", draft, site.name], { stdio: ["ignore", "pipe", "inherit"] });
      tar.on("error", (e) => tar.stdout.destroy(e));
      // not a truncated file that looks whole
      tar.on("close", (code) => (clean().catch((e) => console.error("pack:", e)), code && tar.stdout.destroy(new Error(`tar: ${code}`))));
      return tar.stdout;
    } catch (e) {
      await clean();
      throw e;
    }
  }

  // ─── Process ────────────────────────────────────────────────────────────────

  /** The management above, for another process on this machine: whoever may open the socket may use it. */
  listen(path: string): Promise<Server> {
    const verbs: Record<string, (args: Args) => unknown> = {
      url: ({ name }) => this.url(String(name ?? "*")),
      list: () => this.list(),
      check: (args) => this.check(args),
      create: (args) => this.create(args),
      enter: (args) => this.enter(args),
      copy: (args) => this.copy(args),
      set: (args) => this.set(args),
      remove: (args) => this.remove(args),
      pack: (args) => this.pack(args),
    };
    return listen(path, async (verb, args) => {
      if (!Object.hasOwn(verbs, verb)) throw new Error(`unknown verb "${verb}"`);
      return verbs[verb](args);
    });
  }

  /** Everything the process needs: serves the sites and the socket, tidies up, and ends in order. */
  async serve({ port, hostname, socket }: { port: number; hostname?: string; socket: string }): Promise<void> {
    await this.#sites;
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => this.close().finally(() => process.exit()));
    await this.listen(socket);
    sys.serve({ port, hostname }, this.fetch);
    this.prepare();
    this.#tick = setInterval(() => {
      this.tidy();
      this.prepare();
    }, TICK);
    // One site's stray error must not end the others; what fails above should.
    process.on("unhandledRejection", (e) => console.error("unhandled rejection:", e));
    process.on("uncaughtException", (e) => console.error("uncaught exception:", e));
  }
}

/** The files and a consistent copy of the database, while the site goes on. */
async function clone(from: string, to: string, change: (db: Db) => Promise<unknown>) {
  if (await exists(from + DB)) {
    const { DatabaseSync, backup } = await import("node:sqlite");
    // online backup instead of VACUUM INTO: Deno 2.9.10 sets SQLITE_LIMIT_ATTACHED=0
    const src = new DatabaseSync(from + DB, { readOnly: true });
    try { await backup(src, to + DB); } finally { src.close(); }
    await using copy = new Db(`sqlite:${to}${DB}`);
    await change(copy);
  }
  const skip = new Set(["cache", "tmp", INFO, DB, DB + "-wal", DB + "-shm"]);
  for (const entry of await readdir(from)) if (!skip.has(entry)) await cp(from + entry, to + entry, { recursive: true });
}

/** Writes site metadata atomically. */
async function save(at: string, info: Info) {
  await writeFile(`${at}/${INFO}.new`, JSON.stringify(info, null, 2), { mode: 0o600 });
  await rename(`${at}/${INFO}.new`, `${at}/${INFO}`);
}

/** Ends the modules' timers and listeners, dependents first, and closes the database. */
async function stop(app: App) {
  for (const { name } of app.modules.linked().toReversed()) app.modules.unlink(name);
  await app.db.close();
}

/** What runs a packed site beside a checkout of qino (folder `qino`). */
const SERVER = `import { App, sys } from "@qino/qino";

export const app = new App({
  dir: import.meta.resolve("./"),
  db: \`sqlite:\${import.meta.dirname}/${DB}\`,
  trustedProxyHops: Number(sys.env("QINO_PROXY_HOPS")) || 0,
});
const qino = new URL("../../", import.meta.resolve("@qino/qino")).href;
// the site was packed without knowing where qino is here
await app.db.exec\`UPDATE module SET url = \${qino} || substr(url, ${PACKED.length + 1}) WHERE url LIKE '${PACKED}%'\`;
app.stores.add(qino + "module/store.json");
await app.init();

const url = sys.env("QINO_URL");
if (url) await app.settings.core.url(url);
if (import.meta.main) sys.serve({ port: Number(sys.env("PORT")) || 8080, hostname: "127.0.0.1" }, app.fetch);
`;

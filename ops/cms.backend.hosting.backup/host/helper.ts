// The root side of cms.backend.hosting.backup: answers a fixed set of verbs on a unix socket.
// No dependencies but the runtime, so nothing else runs as root. Runs on Node, Bun and Deno.
// Uses restic (deduplicated, encrypted snapshots) and rclone (OneDrive, Google Drive, FTP, S3, ...).

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, cp, mkdir, open, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createConnection, createServer } from "node:net";
import * as nodePath from "node:path";
import process from "node:process";
import { promisify } from "node:util";

import type { ChildProcess } from "node:child_process";
import type { Server } from "node:net";

const run = promisify(execFile);
const DEC = new TextDecoder();

/** Host paths and managing instance (`self`, which may be backed up, never restored over itself). */
type Host = {
  www: string;
  units: string;
  caddy: string;
  archive: string;
  envFile: string;
  rcloneConf: string;
  downloads: string;
  /** Assigned databases: `{ database: project }`. */
  databasesFile: string;
  /** Projects left out of the daily run: `[project]`. */
  skipFile: string;
  /** Staging area for database copies; a snapshot holds them under `<dumps>/<project>/`. */
  dumps: string;
  self: string;
};
type Args = Record<string, unknown>;

const NAME = /^(?=.{1,100}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const SNAPSHOT_ID = /^[a-f0-9]{8,64}$/;
const REMOTE_NAME = "qino-backup";
const DEFAULT_RETENTION = { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 };
const C = { ...process.env, LC_ALL: "C" };

const MAX_BUF = 1 << 24;
const exists = (path: string) => stat(path).then(() => true, () => false);
const errText = (e: unknown) => {
  const err = e as { stderr?: string; message?: string };
  return String(err.stderr || err.message || e).trim();
};
const resticArgs = (env: NodeJS.ProcessEnv, args: string[]) =>
  env.RESTIC_REPOSITORY?.startsWith("rclone:") ? ["-o", "rclone.timeout=5m", "-o", "rclone.connections=2", ...args] : args;
const restic = (env: NodeJS.ProcessEnv, args: string[]) => run("restic", resticArgs(env, args), { env, maxBuffer: MAX_BUF });
/** Run an exclusive-lock restic command; clears stale locks (dead PIDs) once on lock error and retries. */
async function resticExclusive(env: NodeJS.ProcessEnv, args: string[]) {
  try {
    return await restic(env, args);
  } catch (e) {
    if (!/repository is already locked/i.test(errText(e))) throw e;
    await restic(env, ["unlock"]);
    return restic(env, args);
  }
}
const writeSecret = async (path: string, text: string) => {
  await writeFile(path, text, { mode: 0o600 });
  await chmod(path, 0o600);
};
const pruneArgs = (r: { keepDaily: number; keepWeekly: number; keepMonthly: number }) => [
  "forget", "--prune", "--group-by", "tags",
  "--keep-daily", String(r.keepDaily),
  "--keep-weekly", String(r.keepWeekly),
  "--keep-monthly", String(r.keepMonthly),
];
const checkName = (name: unknown) => {
  if (typeof name !== "string" || !NAME.test(name)) throw new Error("invalid project name");
  return name;
};
const checkId = (id: unknown) => {
  if (typeof id !== "string" || !SNAPSHOT_ID.test(id)) throw new Error("invalid snapshot id");
  return id;
};
const projectTag = (name: string) => `project:${name}`;

/** Parse simple KEY=VALUE lines from `/etc/qino-hosting/backup.env`. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let val = line.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    else if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1).replaceAll(`'"'"'`, "'"); // undo formatEnv's quoting
    out[line.slice(0, eq).trim()] = val;
  }
  return out;
}

/** Serialize env key/value pairs safely (single-quoted, no shell expansion). */
export function formatEnv(vars: Record<string, string>): string {
  if (Object.values(vars).some((v) => /[\r\n]/.test(v))) throw new Error("line breaks are not allowed in settings");
  return Object.entries(vars)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}='${v.replaceAll("'", "'\"'\"'")}'`)
    .join("\n") + "\n";
}

/** Mask embedded credentials in repository URLs before returning to the UI. */
export function maskRepo(repo: string): string {
  return repo.replace(/(:\/\/[^:/@\s]+):[^@\s]+@/, "$1:***@");
}

/** Build an rclone.conf remote block for FTP, OneDrive or Google Drive. */
export function buildRcloneRemote(opts: {
  type: "ftp" | "onedrive" | "drive";
  host?: string;
  port?: number;
  user?: string;
  obscuredPass?: string;
  token?: string;
  driveId?: string;
  driveType?: string;
}): string {
  const lines = [`[${REMOTE_NAME}]`, `type = ${opts.type}`];
  if (opts.type === "ftp") {
    if (!opts.host || !opts.user) throw new Error("FTP host and user are required");
    lines.push(`host = ${opts.host.trim()}`, `user = ${opts.user.trim()}`);
    if (opts.port) lines.push(`port = ${opts.port}`);
    if (opts.obscuredPass) lines.push(`pass = ${opts.obscuredPass}`);
    lines.push("explicit_tls = true");
  } else {
    if (!opts.token?.trim()) throw new Error("OAuth token JSON is required");
    const parsed = JSON.parse(opts.token);
    if (!parsed || typeof parsed !== "object" || !parsed.access_token) throw new Error("invalid OAuth token JSON");
    lines.push(`token = ${JSON.stringify(parsed)}`);
    if (opts.type === "onedrive") {
      if (opts.driveId) lines.push(`drive_id = ${opts.driveId.trim()}`);
      lines.push(`drive_type = ${opts.driveType?.trim() || "personal"}`);
    }
    if (opts.type === "drive") lines.push("scope = drive");
  }
  if (lines.some((line) => /[\r\n]/.test(line))) throw new Error("line breaks are not allowed in a remote's settings");
  return lines.join("\n") + "\n";
}

const within = (root: string, path: string) => path === root || path.startsWith(root + "/");

/** Validate restore/dump paths: must stay strictly inside the project directory or its database copies. */
export function validatePaths(www: string, name: string, paths: string[], dumps?: string): string[] {
  const root = nodePath.resolve(www, name);
  return paths.map((raw) => {
    if (typeof raw !== "string" || !raw || raw.includes("\0")) throw new Error("invalid path");
    const resolved = raw.startsWith("/") ? nodePath.resolve(raw) : nodePath.resolve(root, raw);
    if (!within(root, resolved) && !(dumps && within(nodePath.resolve(dumps, name), resolved))) throw new Error(`path outside project: ${raw}`);
    return resolved;
  });
}

export type Snapshot = {
  id: string;
  shortId: string;
  time: string;
  project: string;
  paths: string[];
  tags: string[];
  filesNew?: number;
  filesTotal?: number;
  dataAdded?: number;
  totalBytes?: number;
};

/** Parse `restic snapshots --json` output into normalized snapshot entries. */
export function parseSnapshots(json: string): Snapshot[] {
  const raw = JSON.parse(json || "[]") as Record<string, unknown>[];
  if (!Array.isArray(raw)) return [];
  return raw.map((s) => {
    const tags = Array.isArray(s.tags) ? s.tags.map(String) : [];
    const tag = tags.find((t) => t.startsWith("project:"));
    const paths = Array.isArray(s.paths) ? s.paths.map(String) : [];
    const summary = (s.summary && typeof s.summary === "object") ? s.summary as Record<string, number> : undefined;
    const id = String(s.id ?? "");
    return {
      id,
      shortId: String(s.short_id ?? id.slice(0, 8)),
      time: String(s.time ?? ""),
      project: tag ? tag.slice("project:".length) : nodePath.basename(paths[0] ?? ""),
      paths,
      tags,
      filesNew: summary?.files_new,
      filesTotal: summary?.total_files_processed,
      dataAdded: summary?.data_added_packed ?? summary?.data_added,
      totalBytes: summary?.total_bytes_processed,
    };
  }).sort((a, b) => b.time.localeCompare(a.time));
}

export type Entry = {
  name: string;
  type: "file" | "dir" | "symlink";
  path: string;
  size: number;
  mtime: string;
};

/** Parse NDJSON output from `restic ls --json <id> [path]`. */
export function parseLs(ndjson: string, projectRoot: string, dirPath?: string): Entry[] {
  const root = nodePath.resolve(projectRoot);
  const target = dirPath ? nodePath.resolve(dirPath) : root;
  const entries: Entry[] = [];
  for (const line of ndjson.split("\n")) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try { obj = JSON.parse(line); } catch { continue; }
    if (obj.struct_type !== "node") continue;
    const p = String(obj.path ?? "");
    if (!p || p === target) continue;
    if (nodePath.dirname(p) !== target) continue;
    entries.push({
      name: String(obj.name ?? nodePath.basename(p)),
      type: obj.type === "dir" ? "dir" : obj.type === "symlink" ? "symlink" : "file",
      path: p,
      size: Number(obj.size ?? 0),
      mtime: String(obj.mtime ?? ""),
    });
  }
  return entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
}

/** Parse the summary line from `restic backup --json` NDJSON output. */
export function parseBackupSummary(ndjson: string): {
  snapshotId: string;
  filesNew: number;
  filesChanged: number;
  filesTotal: number;
  dataAdded: number;
  totalBytes: number;
  duration: number;
} {
  for (const line of ndjson.split("\n").reverse()) {
    if (!line.trim()) continue;
    try {
      const obj = JSON.parse(line);
      if (obj.message_type === "summary") {
        return {
          snapshotId: String(obj.snapshot_id ?? ""),
          filesNew: Number(obj.files_new ?? 0),
          filesChanged: Number(obj.files_changed ?? 0),
          filesTotal: Number(obj.total_files_processed ?? 0),
          dataAdded: Number(obj.data_added_packed ?? obj.data_added ?? 0),
          totalBytes: Number(obj.total_bytes_processed ?? 0),
          duration: Number(obj.total_duration ?? 0),
        };
      }
    } catch { /* skip non-JSON lines */ }
  }
  return { snapshotId: "", filesNew: 0, filesChanged: 0, filesTotal: 0, dataAdded: 0, totalBytes: 0, duration: 0 };
}

const keepNum = (v: string | undefined, fallback: number) => v != null && /^\d+$/.test(v) ? Number(v) : fallback;

async function loadConfig(host: Host) {
  const raw = await readFile(host.envFile, "utf8").catch(() => "");
  const vars = parseEnv(raw);
  return {
    vars,
    repo: vars.RESTIC_REPOSITORY ?? "",
    configured: !!(vars.RESTIC_REPOSITORY && vars.RESTIC_PASSWORD),
    retention: {
      keepDaily: Math.max(1, keepNum(vars.BACKUP_KEEP_DAILY, DEFAULT_RETENTION.keepDaily)),
      keepWeekly: keepNum(vars.BACKUP_KEEP_WEEKLY, DEFAULT_RETENTION.keepWeekly),
      keepMonthly: keepNum(vars.BACKUP_KEEP_MONTHLY, DEFAULT_RETENTION.keepMonthly),
    },
    env: {
      ...C,
      ...vars,
      RCLONE_CONFIG: vars.RCLONE_CONFIG || host.rcloneConf,
      RESTIC_CACHE_DIR: vars.RESTIC_CACHE_DIR || "/var/cache/qino-hosting-backup",
    },
  };
}

async function requireConfig(host: Host) {
  const cfg = await loadConfig(host);
  if (!cfg.configured) throw new Error("backup repository is not configured");
  return cfg;
}

async function projectNames(host: Host): Promise<string[]> {
  const units = new Set(await readdir(host.units).catch(() => []));
  const dirs = await readdir(host.www, { withFileTypes: true }).catch(() => []);
  return dirs.filter((d) => d.isDirectory() && units.has(`${d.name}.service`)).map((d) => d.name).sort();
}

async function toolVersion(bin: string, flag = "version"): Promise<string | null> {
  return run(bin, [flag], { env: C }).then((r) => r.stdout.split("\n")[0].trim() || null, () => null);
}

/** Unix seconds of a systemd timestamp in UTC (`Wed 2026-12-16 02:38:24 UTC`), null if there is none. */
export function parseTimestamp(text = ""): number | null {
  const [, date, time] = /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/.exec(text) ?? [];
  return date ? Date.parse(`${date}T${time}Z`) / 1000 : null;
}

async function timerStatus() {
  // timers ignore --timestamp=unix, but follow TZ
  const show = await run("systemctl", ["show",
    "-p", "ActiveState,NextElapseUSecRealtime,LastTriggerUSec", "qino-hosting-backup.timer"], { env: { ...C, TZ: "UTC" } })
    .then((r) => Object.fromEntries(r.stdout.trim().split("\n").map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i), l.slice(i + 1)];
    })), () => ({} as Record<string, string>));
  return {
    active: show.ActiveState === "active",
    next: parseTimestamp(show.NextElapseUSecRealtime),
    last: parseTimestamp(show.LastTriggerUSec),
  };
}

const SNAPSHOT_TTL_MS = 60_000;
const LS_CACHE_MAX = 64;

export type RunningBackup = {
  project: string;
  phase: "prepare" | "backup" | "prune";
  index: number;
  total: number;
  percent: number;
  bytesDone: number;
  totalBytes: number;
  started: number;
};

export type LastRun = {
  finished: number;
  results: { name: string; snapshotId: string; filesTotal: number }[];
  errors: { name: string; error: string }[];
};

/** Parse a `restic backup --json` status progress line, or null for non-status lines. */
export function parseBackupProgress(line: string): {
  percent: number;
  bytesDone: number;
  totalBytes: number;
  filesDone: number;
  totalFiles: number;
} | null {
  if (!line.trim()) return null;
  try {
    const obj = JSON.parse(line);
    if (obj.message_type !== "status") return null;
    return {
      percent: Math.round(Number(obj.percent_done ?? 0) * 100),
      bytesDone: Number(obj.bytes_done ?? 0),
      totalBytes: Number(obj.total_bytes ?? 0),
      filesDone: Number(obj.files_done ?? 0),
      totalFiles: Number(obj.total_files ?? 0),
    };
  } catch {
    return null;
  }
}

type SnapshotCache = { repo: string; snapshots: Snapshot[]; error: string; at: number };
const begin = (project: string, phase: RunningBackup["phase"], index: number, total: number, percent = 0): RunningBackup =>
  ({ project, phase, index, total, percent, bytesDone: 0, totalBytes: 0, started: Date.now() });
let cachedTools: { restic: string | null; rclone: string | null; sqlite3: string | null } | null = null;
let snapshotCache: SnapshotCache | null = null;
let inflightSnapshots: Promise<SnapshotCache> | null = null;
let running: RunningBackup | null = null;
let lastRun: LastRun | null = null;
const lsCache = new Map<string, Entry[]>();

async function getTools() {
  if (cachedTools?.restic && cachedTools.rclone && cachedTools.sqlite3) return cachedTools;
  const [restic, rclone, sqlite3] = await Promise.all([
    toolVersion("restic", "version"),
    toolVersion("rclone", "version"),
    toolVersion("sqlite3", "--version"),
  ]);
  return (cachedTools = { restic, rclone, sqlite3 });
}

function fetchSnapshots(repo: string, env: NodeJS.ProcessEnv): Promise<SnapshotCache> {
  if (inflightSnapshots) return inflightSnapshots;
  const p = restic(env, ["snapshots", "--json", "--no-lock"])
    .then(
      ({ stdout }) => ({ repo, snapshots: parseSnapshots(stdout), error: "", at: Date.now() }),
      (e) => ({ repo, snapshots: [], error: errText(e), at: Date.now() }),
    )
    .then((entry) => (snapshotCache = entry))
    .finally(() => { inflightSnapshots = null; });
  return (inflightSnapshots = p);
}

/** Server backup overview: tools, repository config, projects, snapshots and timer status.
 *  Uses an in-memory snapshot cache (stale-while-revalidate) so page loads stay fast; pass `refresh: true` to bypass. */
async function status(host: Host, args: Args = {}) {
  const cfg = await loadConfig(host);
  const [tools, projects, skipped, databases, timer, lastLog] = await Promise.all([
    getTools(),
    projectNames(host),
    skippedProjects(host),
    databaseList(host),
    timerStatus(),
    run("journalctl", ["-u", "qino-hosting-backup-run.service", "-n", "40", "--no-pager", "-o", "short-iso"], { env: C })
      .then((r) => r.stdout.trim(), () => ""),
  ]);
  let snapshots: Snapshot[] = [];
  let repoError = "";
  if (cfg.configured && tools.restic) {
    const fresh = snapshotCache && snapshotCache.repo === cfg.repo && !args.refresh;
    if (fresh) {
      snapshots = snapshotCache!.snapshots;
      repoError = snapshotCache!.error;
      if (Date.now() - snapshotCache!.at > SNAPSHOT_TTL_MS) fetchSnapshots(cfg.repo, cfg.env).catch(() => {});
    } else {
      const entry = await fetchSnapshots(cfg.repo, cfg.env);
      snapshots = entry.snapshots;
      repoError = entry.error;
    }
  }
  return {
    configured: cfg.configured,
    repo: maskRepo(cfg.repo),
    repoError,
    tools,
    retention: cfg.retention,
    timer,
    self: host.self,
    projects,
    skipped,
    databases,
    snapshots,
    running,
    lastRun,
    lastLog,
  };
}

export type Status = Awaited<ReturnType<typeof status>>;

export type Database = { name: string; size: number; project: string };

const readJson = <T>(path: string, fallback: T): Promise<T> =>
  readFile(path, "utf8").then(JSON.parse, (e) => {
    if (e.code === "ENOENT") return fallback;
    throw e;
  });
const writeJson = (path: string, data: unknown) => writeSecret(path, JSON.stringify(data, null, 2) + "\n");

const assignments = (host: Host) => readJson<Record<string, string>>(host.databasesFile, {});
const skippedProjects = (host: Host) => readJson<string[]>(host.skipFile, []);

/** Include a project in the daily run (the default) or leave it out; it can still be backed up on its own. */
async function schedule(host: Host, args: Args) {
  const name = checkName(args.name);
  if (typeof args.daily !== "boolean") throw new Error("daily must be true or false");
  const others = (await skippedProjects(host)).filter((n) => n !== name);
  await writeJson(host.skipFile, args.daily ? others : [...others, name].sort());
  return { name, daily: args.daily };
}

/** The server's MariaDB databases and the project each belongs to; none without MariaDB. */
async function databaseList(host: Host): Promise<Database[]> {
  const sql = `SELECT s.schema_name, COALESCE(SUM(t.data_length + t.index_length), 0)
    FROM information_schema.schemata s LEFT JOIN information_schema.tables t ON t.table_schema = s.schema_name
    WHERE s.schema_name NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
    GROUP BY s.schema_name ORDER BY s.schema_name`;
  const [assigned, rows] = await Promise.all([
    assignments(host),
    run("mariadb", ["-N", "-B", "-e", sql], { env: C }).then((r) => r.stdout.trim(), () => ""),
  ]);
  return rows.split("\n").filter(Boolean).map((row) => {
    const [name, size] = row.split("\t");
    return { name, size: Number(size), project: assigned[name] ?? "" };
  });
}

/** Assign a database to a project, whose backups then include it; without `name` it belongs to none. */
async function assign(host: Host, args: Args) {
  const database = String(args.database ?? "");
  const assigned = await assignments(host);
  if (args.name) {
    const name = checkName(args.name);
    if (!(await projectNames(host)).includes(name)) throw new Error(`project not found: ${name}`);
    if (!(await databaseList(host)).some((d) => d.name === database)) throw new Error(`database not found: ${database}`);
    assigned[database] = name;
  } else delete assigned[database];
  await writeJson(host.databasesFile, assigned);
  return { database, name: assigned[database] ?? "" };
}

/** SQLite files of a project, relative to `root`. Hidden, `cache` and `node_modules` directories are skipped. */
export async function findSqlite(root: string, dir = ""): Promise<string[]> {
  const found: string[] = [];
  for (const e of await readdir(nodePath.join(root, dir), { withFileTypes: true })) {
    const rel = nodePath.join(dir, e.name);
    if (e.isDirectory()) {
      if (!e.name.startsWith(".") && e.name !== "cache" && e.name !== "node_modules") found.push(...await findSqlite(root, rel));
    } else if (e.isFile() && /\.(sqlite3?|db)$/.test(e.name) && await isSqlite(nodePath.join(root, rel))) found.push(rel);
  }
  return found;
}

async function isSqlite(path: string) {
  const file = await open(path);
  try {
    const { buffer } = await file.read(new Uint8Array(16), 0, 16, 0);
    return DEC.decode(buffer) === "SQLite format 3\0";
  } finally {
    await file.close();
  }
}

/** Restic exclude patterns: the live SQLite files that were copied, never the copies (whatever `.backupignore` says). */
export function dumpExcludes(root: string, stage: string, sqlite: string[]): string {
  const literal = (path: string) => path.replace(/[\\*?[\]]/g, "\\$&").replaceAll("$", "$$$$"); // restic expands $VAR, $$ is a $
  const live = sqlite.flatMap((rel) => ["", "-wal", "-shm", "-journal"].map((end) => literal(nodePath.join(root, rel)) + end));
  return [...live, `!${literal(stage)}`, `!${literal(stage)}/**`].join("\n") + "\n";
}

/** Project files are only touched as the project's user: root would follow its symlinks and leave root-owned `-wal` files. */
const asUser = (name: string, cmd: string[]) => run("runuser", ["-u", name, "--", ...cmd], { cwd: "/", env: C, maxBuffer: MAX_BUF });

const dumpMariadb = (database: string, file: string) => run("mariadb-dump", [
  "--single-transaction", "--quick", "--routines", "--events", "--skip-dump-date", "--add-drop-database",
  `--result-file=${file}`, "--databases", "--", database,
], { env: C, maxBuffer: MAX_BUF });

const stageOf = (host: Host, name: string) => nodePath.resolve(host.dumps, name);

/** Empty staging area of a project: `sqlite/` belongs to its user, `mariadb/` to root. */
async function openStage(host: Host, name: string) {
  const stage = stageOf(host, name);
  await rm(stage, { recursive: true, force: true });
  await mkdir(nodePath.join(stage, "sqlite"), { recursive: true });
  await mkdir(nodePath.join(stage, "mariadb"));
  await ownStage(host, name);
  return stage;
}

async function ownStage(host: Host, name: string) {
  const stage = stageOf(host, name);
  for (const dir of [host.dumps, stage]) await chmod(dir, 0o711);
  await chmod(nodePath.join(stage, "mariadb"), 0o700);
  await chmod(nodePath.join(stage, "sqlite"), 0o700);
  await run("chown", ["-Rh", `${name}:`, nodePath.join(stage, "sqlite")], { env: C });
}

async function closeStage(host: Host, name: string) {
  for (const path of [stageOf(host, name), `${stageOf(host, name)}.exclude`]) await rm(path, { recursive: true, force: true });
}

/** Consistent copies of a project's databases. One that fails is reported, the others and the files are still backed up. */
async function dumpDatabases(host: Host, name: string, stage: string) {
  const root = nodePath.join(host.www, name);
  const sqlite: string[] = [];
  const errors: string[] = [];
  const files = await findSqlite(root).catch((e) => (errors.push(errText(e)), []));
  for (const rel of files) {
    const copy = nodePath.join(stage, "sqlite", rel);
    try {
      await asUser(name, ["mkdir", "-p", nodePath.dirname(copy)]);
      await asUser(name, ["sqlite3", "-cmd", ".timeout 10000", nodePath.resolve(root, rel), `.backup ${JSON.stringify(copy)}`]);
      if (!await isSqlite(copy)) throw new Error("no valid copy");
      sqlite.push(rel);
    } catch (e) {
      await rm(copy, { force: true });
      errors.push(`${rel}: ${errText(e)}`);
    }
  }
  let mariadb = 0;
  const assigned = await assignments(host).catch((e) => (errors.push(errText(e)), {}));
  for (const [database, project] of Object.entries(assigned)) {
    if (project !== name) continue;
    const file = nodePath.join(stage, "mariadb", `${encodeURIComponent(database)}.sql`);
    try {
      await dumpMariadb(database, file);
      mariadb++;
    } catch (e) {
      await rm(file, { force: true }); // half a dump must not look like a backup
      errors.push(`${database}: ${errText(e)}`);
    }
  }
  return { sqlite, count: sqlite.length + mariadb, errors };
}

/** MariaDB databases among the restored copies. One that belongs to another project by now is refused. */
async function stagedMariadb(host: Host, name: string, stage: string) {
  const assigned = await assignments(host);
  return (await readdir(nodePath.join(stage, "mariadb"))).map((file) => {
    const database = decodeURIComponent(file.replace(/\.sql$/, ""));
    if (assigned[database] && assigned[database] !== name) throw new Error(`database ${database} belongs to ${assigned[database]}`);
    return { database, file: nodePath.join(stage, "mariadb", file) };
  });
}

const REPLACE_SQLITE = `mkdir -p "$(dirname "$2")" && cp "$1" "$2.restore" && rm -f "$2-wal" "$2-shm" "$2-journal" && mv -f "$2.restore" "$2"`;

/** Run optional project lifecycle hook `backup.sh <action>` as the project user. */
async function runHook(host: Host, name: string, action: "prepare" | "cleanup" | "restore") {
  const root = nodePath.join(host.www, name);
  const hook = nodePath.join(root, "backup.sh");
  if (!await exists(hook)) return;
  await run("runuser", ["-u", name, "--", "/bin/sh", hook, action], { cwd: root, env: C, maxBuffer: 1 << 22 });
}

/** Back up a single project: optional pre-hook, database copies, restic snapshot with live progress, cleanup. */
async function backupOne(host: Host, name: string, env: NodeJS.ProcessEnv, index = 1, total = 1) {
  const root = nodePath.join(host.www, name);
  if (!await exists(root)) throw new Error(`project not found: ${name}`);
  running = begin(name, "prepare", index, total);
  await runHook(host, name, "prepare");
  try {
    const stage = await openStage(host, name);
    const dumped = await dumpDatabases(host, name, stage);
    running = { ...running, phase: "backup" };
    const targets = [root];
    const unit = nodePath.join(host.units, `${name}.service`);
    const site = nodePath.join(host.caddy, `${name}.caddy`);
    if (await exists(unit)) targets.push(unit);
    if (await exists(site)) targets.push(site);

    const args = ["backup", "--json", "--tag", projectTag(name), "--compression", "auto", "--exclude-caches"];
    const ignore = nodePath.join(root, ".backupignore");
    if (await exists(ignore)) args.push("--exclude-file", ignore);
    if (dumped.count) {
      targets.push(stage);
      const excludes = `${stage}.exclude`;
      await writeSecret(excludes, dumpExcludes(nodePath.resolve(root), stage, dumped.sqlite));
      args.push("--exclude-file", excludes); // last: its patterns win
    }
    args.push(...targets);

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn("restic", resticArgs(env, args), { env });
      let out = "", err = "", partial = "";
      child.stdout.on("data", (chunk) => {
        partial += chunk;
        const lines = partial.split("\n");
        partial = lines.pop() ?? "";
        for (const line of lines) {
          const p = parseBackupProgress(line);
          if (!p) out += line + "\n";
          else if (running) running = { ...running, percent: p.percent, bytesDone: p.bytesDone, totalBytes: p.totalBytes };
        }
      });
      child.stderr.on("data", (chunk) => err += chunk);
      child.on("error", reject);
      child.on("close", (code) => code === 0 ? resolve(out + partial) : reject(new Error(err.trim() || `restic backup exited ${code}`)));
    });
    return { name, ...parseBackupSummary(stdout), databases: dumped.count, dumpErrors: dumped.errors };
  } finally {
    await closeStage(host, name);
    await runHook(host, name, "cleanup").catch(() => {});
  }
}

async function runBackupJob(host: Host, cfg: Awaited<ReturnType<typeof loadConfig>>, names: string[], prune: boolean) {
  const results = [];
  const errors: { name: string; error: string }[] = [];
  try {
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      try {
        const { dumpErrors, ...result } = await backupOne(host, name, cfg.env, i + 1, names.length);
        results.push(result);
        for (const error of dumpErrors) errors.push({ name, error });
      } catch (e) {
        errors.push({ name, error: errText(e) });
      }
    }
    let pruned = "";
    if (prune && results.length) {
      running = begin("", "prune", names.length, names.length, 100);
      pruned = await resticExclusive(cfg.env, pruneArgs(cfg.retention))
        .then((r) => r.stdout.trim(), (e) => (errors.push({ name: "prune", error: errText(e) }), ""));
    }
    lastRun = { finished: Date.now(), results, errors };
    return { results, errors, pruned };
  } finally {
    running = null;
    snapshotCache = null;
    // warm snapshot cache right away so the next UI poll shows the new snapshots without delay
    fetchSnapshots(cfg.repo, cfg.env).catch(() => {});
  }
}

/** The projects of the daily run. An unreadable skip list skips nothing: one backup too many beats a missing one. */
async function dailyProjects(host: Host) {
  const skipped = await skippedProjects(host).catch((): string[] => []);
  return (await projectNames(host)).filter((name) => !skipped.includes(name));
}

/** Back up one project or all projects of the daily run (then with retention prune).
 *  With `async: true`, returns immediately while progress is exposed via `status.running`. */
async function backup(host: Host, args: Args) {
  const cfg = await requireConfig(host);
  if (running) throw new Error(`backup already running (${running.project || running.phase})`);
  const names = args.name ? [checkName(args.name)] : await dailyProjects(host);
  if (!names.length) throw new Error("no projects to back up");
  await mkdir(cfg.env.RESTIC_CACHE_DIR, { recursive: true });
  const prune = !args.name;

  if (args.async) {
    running = begin(names[0], "prepare", 1, names.length);
    // chain onto `queue` so restore/forget/configure wait for the background backup to release the repo lock
    queue = queue.catch(() => {}).then(() => runBackupJob(host, cfg, names, prune));
    return { started: true, total: names.length };
  }
  return runBackupJob(host, cfg, names, prune);
}

/** List files and directories inside a snapshot under the project's root (or a sub-path).
 *  Snapshots are immutable, so directory listings are cached in memory and queried with `--no-lock`. */
async function ls(host: Host, args: Args) {
  const cfg = await requireConfig(host);
  const id = checkId(args.id);
  const name = checkName(args.name);
  const root = nodePath.resolve(host.www, name);
  const databases = stageOf(host, name);
  const target = args.path ? validatePaths(host.www, name, [String(args.path)], host.dumps)[0] : root;
  const key = `${cfg.repo}\0${id}\0${target}`;
  let entries = lsCache.get(key);
  if (!entries) {
    const { stdout } = await restic(cfg.env, ["ls", "--json", "--no-lock", id, target]);
    entries = parseLs(stdout, root, target);
    if (lsCache.size >= LS_CACHE_MAX) lsCache.delete(lsCache.keys().next().value!);
    lsCache.set(key, entries);
  }
  return { path: target, root: within(databases, target) ? databases : root, databases, entries };
}

/** Restore a full project (with its databases) or selected paths from a snapshot.
 *  Stops unit, archives current state, restores, restarts. */
async function restore(host: Host, args: Args) {
  const cfg = await requireConfig(host);
  const id = checkId(args.id);
  const name = checkName(args.name);
  if (name === host.self) throw new Error("will not restore over the managing instance");
  const root = nodePath.resolve(host.www, name);
  // an empty selection must not turn into a full restore
  if (Array.isArray(args.paths) && !args.paths.length) throw new Error("nothing selected");
  const paths = Array.isArray(args.paths) ? validatePaths(host.www, name, args.paths.map(String), host.dumps) : [root, stageOf(host, name)];

  const include = (list: string[]) =>
    restic(cfg.env, ["restore", id, "--target", "/", ...list.flatMap((p) => ["--include", p])]);

  try {
    // database copies first: nothing is stopped or changed yet if they cannot be restored
    const stage = await openStage(host, name);
    const copies = paths.filter((p) => within(stage, p));
    const files = paths.filter((p) => !within(stage, p));
    if (copies.length) {
      await include(copies);
      await ownStage(host, name);
    }
    const sqlite = await findSqlite(nodePath.join(stage, "sqlite"));
    const mariadb = await stagedMariadb(host, name, stage);
    if (!files.length && !sqlite.length && !mariadb.length) throw new Error("no databases in this selection");

    const wasActive = await run("systemctl", ["is-active", `${name}.service`], { env: C })
      .then(() => true, () => false);
    if (wasActive) await run("systemctl", ["stop", `${name}.service`], { env: C });

    const stamp = new Date().toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
    const safety = nodePath.join(host.archive, `${name}-pre-restore-${stamp}`);
    try {
      await mkdir(safety, { recursive: true });
      if (await exists(root)) await cp(root, nodePath.join(safety, name), { recursive: true });
      if (mariadb.length) {
        await mkdir(nodePath.join(safety, "mariadb"), { mode: 0o700 });
        const existing = new Set((await databaseList(host)).map((d) => d.name));
        for (const { database, file } of mariadb) {
          if (existing.has(database)) await dumpMariadb(database, nodePath.join(safety, "mariadb", nodePath.basename(file)));
        }
      }

      if (files.length) {
        await include(files);
        if (await exists(root)) await run("chown", ["-R", `${name}:${name}`, root], { env: C });
      }
      for (const rel of sqlite) {
        await asUser(name, ["sh", "-c", REPLACE_SQLITE, "sh", nodePath.join(stage, "sqlite", rel), nodePath.join(root, rel)]);
      }
      for (const { file } of mariadb) await run("sh", ["-c", 'mariadb < "$1"', "sh", file], { env: C, maxBuffer: MAX_BUF });
      if (files.length) await runHook(host, name, "restore");
    } catch (e) {
      throw new Error(`${errText(e)}\nPrevious state: ${safety}`);
    } finally {
      if (wasActive) await run("systemctl", ["start", `${name}.service`], { env: C }).catch(() => {});
    }
    return { name, id, paths, safety };
  } finally {
    await closeStage(host, name);
  }
}

/** Dump a single file or directory (as tar) from a snapshot to a temporary download file readable by the manager group. */
async function dump(host: Host, args: Args) {
  const cfg = await requireConfig(host);
  const id = checkId(args.id);
  const name = checkName(args.name);
  const [target] = validatePaths(host.www, name, [String(args.path ?? "")], host.dumps);
  const isDir = !!args.isDir;

  await mkdir(host.downloads, { recursive: true });
  const token = randomBytes(12).toString("hex");
  const base = nodePath.basename(target) || name;
  const filename = isDir ? `${base}.tar` : base;
  const outPath = nodePath.join(host.downloads, token);

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("restic", resticArgs(cfg.env, ["dump", "--no-lock", id, target]), { env: cfg.env });
      const out = createWriteStream(outPath, { mode: 0o640 });
      let stderr = "";
      child.stderr.on("data", (d) => stderr += d);
      child.stdout.pipe(out);
      child.on("error", reject);
      out.on("error", reject);
      child.on("close", (code) => {
        out.end(() => code === 0 ? resolve() : reject(new Error(stderr.trim() || `restic dump exited ${code}`)));
      });
    });
  } catch (e) {
    await rm(outPath, { force: true }).catch(() => {});
    throw e;
  }

  // auto-clean temporary download file after 5 minutes
  setTimeout(() => {
    dumps.delete(token);
    rm(outPath, { force: true }).catch(() => {});
  }, 5 * 60_000).unref?.();
  const { size } = await stat(outPath);
  dumps.set(token, { file: outPath, name: filename, size, isDir });
  return { token, name: filename, size };
}

/** Dumped files waiting to be downloaded, by token; each token is good for one download. */
const dumps = new Map<string, { file: string; name: string; size: number; isDir: boolean }>();

/** Hand out a dumped file by the token `dump` returned. */
function download(_host: Host, args: Args) {
  const token = String(args.token ?? "");
  const found = dumps.get(token);
  if (!found) throw new Error("download expired");
  dumps.delete(token);
  return Promise.resolve(found);
}

/** Forget a single snapshot or apply the configured retention policy and prune. */
async function forget(host: Host, args: Args) {
  const cfg = await requireConfig(host);
  const cmd = args.id ? ["forget", checkId(args.id), "--prune"] : pruneArgs(cfg.retention);
  const { stdout } = await resticExclusive(cfg.env, cmd);
  snapshotCache = null;
  return { log: stdout.trim() };
}

/** Verify repository integrity (`restic check`). */
async function check(host: Host) {
  const cfg = await requireConfig(host);
  return { log: (await resticExclusive(cfg.env, ["check"])).stdout.trim() };
}

/** Configure the backup target (OneDrive, Google Drive, FTP, or custom restic repo) and initialize if needed. */
async function configure(host: Host, args: Args) {
  const type = String(args.type ?? "custom");
  const prev = await loadConfig(host);
  const password = String(args.password ?? "").trim() || prev.vars.RESTIC_PASSWORD || "";
  if (!password) throw new Error("repository password is required");

  await mkdir(nodePath.dirname(host.envFile), { recursive: true });
  let repo = "";

  if (type === "ftp" || type === "onedrive" || type === "drive") {
    const remotePath = String(args.path ?? "qino-backups").trim().replace(/^\/+/, "");
    const obscuredPass = type === "ftp" && args.pass
      ? (await run("rclone", ["obscure", String(args.pass)], { env: C })).stdout.trim()
      : undefined;
    const conf = buildRcloneRemote({
      type,
      host: args.host ? String(args.host) : undefined,
      port: args.port ? Number(args.port) : undefined,
      user: args.user ? String(args.user) : undefined,
      obscuredPass,
      token: args.token ? String(args.token) : undefined,
      driveId: args.driveId ? String(args.driveId) : undefined,
      driveType: args.driveType ? String(args.driveType) : undefined,
    });
    await writeSecret(host.rcloneConf, conf);
    repo = `rclone:${REMOTE_NAME}:${remotePath}`;
  } else {
    repo = String(args.repo ?? "").trim();
    if (!repo) throw new Error("repository URL is required");
    if (typeof args.rcloneConfig === "string" && args.rcloneConfig.trim()) {
      await writeSecret(host.rcloneConf, args.rcloneConfig.trim() + "\n");
    }
  }

  const keepDaily = Math.max(1, Number(args.keepDaily) || prev.retention.keepDaily);
  const keepWeekly = Math.max(0, Number(args.keepWeekly ?? prev.retention.keepWeekly));
  const keepMonthly = Math.max(0, Number(args.keepMonthly ?? prev.retention.keepMonthly));

  await writeSecret(host.envFile, formatEnv({
    RESTIC_REPOSITORY: repo,
    RESTIC_PASSWORD: password,
    RCLONE_CONFIG: host.rcloneConf,
    BACKUP_KEEP_DAILY: String(keepDaily),
    BACKUP_KEEP_WEEKLY: String(keepWeekly),
    BACKUP_KEEP_MONTHLY: String(keepMonthly),
  }));

  const cfg = await loadConfig(host);
  let initialized = false;
  try {
    await restic(cfg.env, ["snapshots", "--json", "--no-lock"]);
  } catch {
    await restic(cfg.env, ["init"]);
    initialized = true;
  }
  snapshotCache = null;
  lsCache.clear();
  return { repo: maskRepo(repo), initialized };
}

/** Extract the local auth URL printed by `rclone authorize --auth-no-open-browser`. */
export function parseRcloneAuthUrl(text: string): string | null {
  return text.match(/http:\/\/127\.0\.0\.1:53682\/auth\?[^\s]+/)?.[0] ?? null;
}

/** Extract the OAuth token JSON printed by `rclone authorize` between `--->` and `<---`. */
export function parseRcloneAuthToken(text: string): string | null {
  const between = text.match(/--->\s*([\s\S]*?)\s*<---/)?.[1]?.trim();
  const candidate = between || text.match(/\{[^{}]*"access_token"[^{}]*\}/)?.[0];
  if (!candidate) return null;
  const parsed = JSON.parse(candidate);
  return parsed && typeof parsed === "object" && parsed.access_token ? JSON.stringify(parsed) : null;
}

/** Validate and normalize a pasted OAuth redirect URL so only rclone's local port 53682 can be reached. */
export function validateAuthCallback(raw: string): string {
  const u = URL.parse(raw.trim());
  if (!u) throw new Error("invalid callback URL");
  if (u.protocol !== "http:" || (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") || u.port !== "53682") {
    throw new Error("callback URL must point to http://127.0.0.1:53682/");
  }
  if (!u.searchParams.get("code")) throw new Error("callback URL is missing the code parameter");
  return `http://127.0.0.1:53682${u.pathname}${u.search}`;
}

type PendingAuth = {
  child: ChildProcess;
  stdout: string;
  stderr: string;
  done: Promise<number>;
  timer: ReturnType<typeof setTimeout>;
};
let pendingAuth: PendingAuth | null = null;

function clearPendingAuth() {
  if (!pendingAuth) return;
  clearTimeout(pendingAuth.timer);
  pendingAuth.child.kill();
  pendingAuth = null;
}

/** Start `rclone authorize <type> --auth-no-open-browser` and return the provider login URL. */
async function authStart(_host: Host, args: Args) {
  const type = String(args.type ?? "");
  if (type !== "drive" && type !== "onedrive") throw new Error("authStart only supports drive or onedrive");
  clearPendingAuth();

  const child = spawn("rclone", ["authorize", type, "--auth-no-open-browser"], { env: C });
  const state: PendingAuth = {
    child,
    stdout: "",
    stderr: "",
    done: new Promise<number>((resolve) => child.on("close", (code) => resolve(code ?? 1))),
    timer: setTimeout(() => clearPendingAuth(), 10 * 60_000),
  };
  state.timer.unref?.();
  pendingAuth = state;

  const localUrl = await new Promise<string>((resolve, reject) => {
    const wait = setTimeout(() => { clearPendingAuth(); reject(new Error("rclone authorize timed out")); }, 10_000);
    const onData = (isErr: boolean) => (chunk: Buffer) => {
      const text = String(chunk);
      if (isErr) state.stderr += text; else state.stdout += text;
      const found = parseRcloneAuthUrl(state.stderr + "\n" + state.stdout);
      if (found) { clearTimeout(wait); resolve(found); }
    };
    child.stdout?.on("data", onData(false));
    child.stderr?.on("data", onData(true));
    child.on("error", (e) => { clearTimeout(wait); clearPendingAuth(); reject(e); });
    child.on("close", (code) => {
      clearTimeout(wait);
      reject(new Error(state.stderr.trim() || `rclone authorize exited ${code}`));
    });
  });

  const res = await fetch(localUrl, { redirect: "manual" });
  const providerUrl = res.headers.get("location");
  if (!providerUrl) { clearPendingAuth(); throw new Error("rclone did not return an OAuth redirect URL"); }
  return { url: providerUrl };
}

/** Forward the browser's localhost callback URL to the waiting `rclone authorize` process and return the token JSON. */
async function authFinish(_host: Host, args: Args) {
  if (!pendingAuth) throw new Error("no active authorization session — click Authorize first");
  const state = pendingAuth;
  const localCallback = validateAuthCallback(String(args.callbackUrl ?? ""));

  let code: number;
  try {
    await fetch(localCallback).catch(() => {});
    code = await Promise.race([
      state.done,
      new Promise<number>((_, reject) => setTimeout(() => reject(new Error("timed out waiting for token")), 30_000)),
    ]);
  } finally {
    clearPendingAuth();
  }

  if (code !== 0) throw new Error(state.stderr.trim() || `rclone authorize failed (exit ${code})`);
  const token = parseRcloneAuthToken(state.stdout);
  if (!token) throw new Error("could not extract OAuth token from rclone output");
  return { token };
}

const CONCURRENT = new Set(["status", "ls", "download", "assign", "schedule", "authStart", "authFinish"]);
const verbs: Record<string, (host: Host, args: Args) => Promise<unknown>> = {
  status, backup, ls, restore, dump, download, forget, check, configure, assign, schedule, authStart, authFinish,
};
/** Mutating backup operations run sequentially to avoid restic repository lock contention. */
let queue: Promise<unknown> = Promise.resolve();

async function answer(line: string, host: Host) {
  try {
    const { verb, ...args } = JSON.parse(line);
    if (!Object.hasOwn(verbs, verb)) throw new Error(`unknown verb "${verb}"`);
    console.log(verb, args.name ?? args.id ?? "");
    const job = CONCURRENT.has(verb)
      ? verbs[verb](host, args)
      : (queue = queue.catch(() => {}).then(() => verbs[verb](host, args)));
    return { ok: true, data: await job };
  } catch (e) {
    return { ok: false, error: errText(e) };
  }
}

/** One request per connection: a JSON line in, a JSON line out. */
export async function serve(path: string, host: Host): Promise<Server> {
  const server = createServer((sock) => {
    let buf = "";
    sock.setTimeout(60 * 60_000, () => sock.destroy()); // initial offsite backups can take a while
    sock.on("error", () => {});
    sock.setEncoding("utf8"); // a character may span two chunks
    sock.on("data", async (chunk) => {
      buf += chunk;
      if (Buffer.byteLength(buf) > 1 << 20) return sock.destroy(); // allow rclone.conf / tokens up to 1 MB
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      sock.removeAllListeners("data");
      sock.end(JSON.stringify(await answer(buf.slice(0, nl), host)) + "\n");
    });
  });
  await rm(path, { force: true });
  await new Promise<void>((resolve) => server.listen(path, () => chmod(path, 0o660).then(() => resolve())));
  return server;
}

if (import.meta.main) {
  const env = process.env;
  const host: Host = {
    www: env.HOSTING_WWW ?? "/var/www/",
    units: env.HOSTING_UNITS ?? "/etc/systemd/system/",
    caddy: env.HOSTING_CADDY ?? "/etc/caddy/sites/",
    archive: env.HOSTING_ARCHIVE ?? "/var/backups/qino-hosting/",
    envFile: env.HOSTING_BACKUP_ENV ?? "/etc/qino-hosting/backup.env",
    rcloneConf: env.HOSTING_RCLONE_CONF ?? "/etc/qino-hosting/rclone.conf",
    downloads: env.HOSTING_BACKUP_DOWNLOADS ?? "/run/qino-hosting-backup/downloads/",
    databasesFile: env.HOSTING_BACKUP_DATABASES ?? "/etc/qino-hosting/databases.json",
    skipFile: env.HOSTING_BACKUP_SKIP ?? "/etc/qino-hosting/backup-skip.json",
    dumps: env.HOSTING_BACKUP_DUMPS ?? "/var/lib/qino-hosting-backup/",
    self: (await run("id", ["-gn"])).stdout.trim(),
  };
  const socket = env.HOSTING_BACKUP_SOCKET ?? "/run/qino-hosting-backup/backup.sock";
  if (process.argv.includes("--run-all")) {
    // trigger through the running helper when available so scheduled backups show live progress in the UI
    const res = await new Promise<{ results?: unknown[]; errors?: unknown[] }>((resolve, reject) => {
      let buf = "";
      const sock = createConnection(socket, () => sock.write(JSON.stringify({ verb: "backup" }) + "\n"));
      sock.setEncoding("utf8");
      sock.on("data", (c) => buf += c);
      sock.on("error", reject);
      sock.on("end", () => {
        try {
          const r = JSON.parse(buf);
          r.ok ? resolve(r.data) : reject(new Error(r.error));
        } catch (e) { reject(e); }
      });
    }).catch((e) => {
      const code = (e as { code?: string })?.code;
      if (code === "ENOENT" || code === "ECONNREFUSED") return backup(host, {});
      throw e;
    });
    console.log(JSON.stringify(res));
    if ("errors" in res && res.errors?.length) process.exit(1);
  } else {
    await serve(socket, host);
  }
}

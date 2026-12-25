import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { call } from "@qino/qino/cms.backend.hosting";
import { assertEquals, assertRejects, assertStringIncludes, assertThrows } from "@qino/qino/tests";

import {
  buildRcloneRemote,
  dumpExcludes,
  findSqlite,
  formatEnv,
  maskRepo,
  parseBackupProgress,
  parseBackupSummary,
  parseEnv,
  parseLs,
  parseRcloneAuthToken,
  parseRcloneAuthUrl,
  parseSnapshots,
  parseTimestamp,
  serve,
  validateAuthCallback,
  validatePaths,
} from "../host/helper.ts";
import manifest from "../manifest.json" with { type: "json" };
import { cms } from "../plugin.ts";
import { browser, overview, renderOverview, renderSnapshots } from "../render.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Status } from "../host/helper.ts";

const t = (strings: TemplateStringsArray) => Promise.resolve(strings.join(""));
const app = { t } as unknown as App;

test("cms.backend.hosting.backup: metadata is wired", () => {
  assertEquals(manifest.name, "cms.backend.hosting.backup");
  assertEquals(manifest.dependencies, ["cms.backend.hosting"]);
  assertEquals(typeof cms.node.parts.overview, "function");
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.hosting.backup: parseEnv and formatEnv roundtrip", () => {
  const env = formatEnv({
    RESTIC_REPOSITORY: "rclone:qino-backup:qino-backups",
    RESTIC_PASSWORD: "s3cr3t'pw",
    EMPTY: "",
  });
  const parsed = parseEnv(`# comment\n\n${env}OTHER="quoted"\n`);
  assertEquals(parsed.RESTIC_REPOSITORY, "rclone:qino-backup:qino-backups");
  assertEquals(parsed.RESTIC_PASSWORD, "s3cr3t'pw");
  assertEquals(parsed.OTHER, "quoted");
  assertEquals("EMPTY" in parsed, false);
});

test("cms.backend.hosting.backup: parseTimestamp reads systemd times, null without one", () => {
  assertEquals(parseTimestamp("Wed 2026-12-16 02:38:24 UTC"), Date.UTC(2026, 11, 16, 2, 38, 24) / 1000);
  assertEquals(parseTimestamp(""), null);
  assertEquals(parseTimestamp(undefined), null);
});

test("cms.backend.hosting.backup: maskRepo hides embedded passwords", () => {
  assertEquals(maskRepo("sftp://user:secret@host/backups"), "sftp://user:***@host/backups");
  assertEquals(maskRepo("rclone:qino-backup:qino-backups"), "rclone:qino-backup:qino-backups");
});

test("cms.backend.hosting.backup: buildRcloneRemote for FTP, OneDrive and Google Drive", () => {
  const ftp = buildRcloneRemote({ type: "ftp", host: "ftp.example.com", port: 21, user: "u", obscuredPass: "abc" });
  assertStringIncludes(ftp, "type = ftp");
  assertStringIncludes(ftp, "host = ftp.example.com");
  assertStringIncludes(ftp, "explicit_tls = true");

  const token = JSON.stringify({ access_token: "tok", refresh_token: "ref" });
  const od = buildRcloneRemote({ type: "onedrive", token, driveType: "business" });
  assertStringIncludes(od, "type = onedrive");
  assertStringIncludes(od, "drive_type = business");

  const gd = buildRcloneRemote({ type: "drive", token });
  assertStringIncludes(gd, "type = drive");
  assertStringIncludes(gd, "scope = drive");

  assertThrows(() => buildRcloneRemote({ type: "ftp", host: "only-host" }));
  assertThrows(() => buildRcloneRemote({ type: "drive", token: "{}" }));
});

test("cms.backend.hosting.backup: validatePaths confines paths to project root", () => {
  assertEquals(validatePaths("/var/www/", "site.ch", ["data/app.sqlite", "/var/www/site.ch/server.ts"]), [
    "/var/www/site.ch/data/app.sqlite",
    "/var/www/site.ch/server.ts",
  ]);
  assertThrows(() => validatePaths("/var/www/", "site.ch", ["../other.ch/data/app.sqlite"]));
  assertThrows(() => validatePaths("/var/www/", "site.ch", ["/etc/passwd"]));
  const copy = "/var/lib/dumps/site.ch/mariadb/site.sql";
  assertEquals(validatePaths("/var/www/", "site.ch", [copy], "/var/lib/dumps/"), [copy]);
  assertThrows(() => validatePaths("/var/www/", "site.ch", [copy]));
  assertThrows(() => validatePaths("/var/www/", "other.ch", [copy], "/var/lib/dumps/"));
  assertThrows(() => validatePaths("/var/www/", "site.ch", ["data/\0bad"]));
});

test("cms.backend.hosting.backup: parseSnapshots normalizes and sorts newest first", () => {
  const snaps = parseSnapshots(JSON.stringify([
    {
      id: "11111111aaaaaaaa",
      short_id: "11111111",
      time: "2026-11-30T02:30:00Z",
      paths: ["/var/www/a.ch"],
      tags: ["project:a.ch"],
      summary: { files_new: 2, total_files_processed: 50, data_added_packed: 4096, total_bytes_processed: 100000 },
    },
    {
      id: "22222222bbbbbbbb",
      short_id: "22222222",
      time: "2026-12-01T02:30:00Z",
      paths: ["/var/www/a.ch"],
      tags: ["project:a.ch"],
    },
  ]));
  assertEquals(snaps.map((s) => s.shortId), ["22222222", "11111111"]);
  assertEquals(snaps[1].project, "a.ch");
  assertEquals(snaps[1].dataAdded, 4096);
});

test("cms.backend.hosting.backup: parseLs lists direct children, dirs before files", () => {
  const ndjson = [
    JSON.stringify({ struct_type: "snapshot", id: "11111111" }),
    JSON.stringify({ struct_type: "node", name: "a.ch", type: "dir", path: "/var/www/a.ch" }),
    JSON.stringify({ struct_type: "node", name: "server.ts", type: "file", path: "/var/www/a.ch/server.ts", size: 512 }),
    JSON.stringify({ struct_type: "node", name: "data", type: "dir", path: "/var/www/a.ch/data", size: 0 }),
    JSON.stringify({ struct_type: "node", name: "app.sqlite", type: "file", path: "/var/www/a.ch/data/app.sqlite", size: 9999 }),
  ].join("\n");
  const entries = parseLs(ndjson, "/var/www/a.ch");
  assertEquals(entries.map((e) => [e.type, e.name]), [["dir", "data"], ["file", "server.ts"]]);
});

test("cms.backend.hosting.backup: parseBackupSummary reads NDJSON summary", () => {
  const out = parseBackupSummary([
    JSON.stringify({ message_type: "status", percent_done: 0.5 }),
    JSON.stringify({
      message_type: "summary",
      snapshot_id: "abcdef1234567890",
      files_new: 3,
      files_changed: 1,
      total_files_processed: 40,
      data_added_packed: 2048,
      total_bytes_processed: 50000,
      total_duration: 1.5,
    }),
  ].join("\n"));
  assertEquals(out.snapshotId, "abcdef1234567890");
  assertEquals(out.filesNew, 3);
  assertEquals(out.dataAdded, 2048);
});

const statusFixture = (o: Partial<Status> = {}): Status => ({
  configured: true,
  repo: "rclone:qino-backup:qino-backups",
  repoError: "",
  tools: { restic: "restic 0.17.0", rclone: "rclone v1.68.0", sqlite3: "3.46.0" },
  retention: { keepDaily: 7, keepWeekly: 4, keepMonthly: 6 },
  timer: { active: true, next: 1796175000, last: 1796088600 },
  self: "ops.example",
  projects: ["a.ch", "ops.example"],
  skipped: [],
  databases: [],
  snapshots: [
    { id: "11111111aaaaaaaa", shortId: "11111111", time: "2026-12-01T02:30:00Z", project: "a.ch", paths: ["/var/www/a.ch"], tags: ["project:a.ch"], dataAdded: 1024, totalBytes: 8192 },
    { id: "22222222bbbbbbbb", shortId: "22222222", time: "2026-12-01T02:30:00Z", project: "ops.example", paths: ["/var/www/ops.example"], tags: ["project:ops.example"], dataAdded: 512, totalBytes: 4096 },
  ],
  running: null,
  lastRun: null,
  lastLog: "",
  ...o,
});

test("cms.backend.hosting.backup: overview links to snapshots dialog without nested details", async () => {
  const out = String(await renderOverview(app, statusFixture()));
  assertStringIncludes(out, "rclone:qino-backup:qino-backups");
  assertStringIncludes(out, `data-snapshots="a.ch"`);
  assertEquals(out.includes("<details class=-snaps>"), false);
  assertStringIncludes(out, "<u2-bytes>1024</u2-bytes>");
});

test("cms.backend.hosting.backup: snapshots dialog renders actions, hides backup for archived and restore for self", async () => {
  const snaps = statusFixture().snapshots;
  const site = String(await renderSnapshots(app, "a.ch", [snaps[0]], { isSelf: false, canBackup: true }));
  assertStringIncludes(site, `data-browse data-id="11111111aaaaaaaa" data-name="a.ch"`);
  assertStringIncludes(site, `data-verb=restore data-id="11111111aaaaaaaa" data-name="a.ch"`);
  assertStringIncludes(site, `data-verb=backup data-name="a.ch"`);
  const self = String(await renderSnapshots(app, "ops.example", [snaps[1]], { isSelf: true, canBackup: false }));
  assertEquals(self.includes(`data-verb=restore`), false);
  assertEquals(self.includes(`data-verb=backup`), false);
});

test("cms.backend.hosting.backup: findSqlite goes by content, skips caches and hidden directories", async () => {
  const dir = await mkdtemp(join(tmpdir(), "backup-sqlite-"));
  try {
    for (const sub of ["data", "cache", ".local", "node_modules"]) {
      await mkdir(join(dir, sub));
      await writeFile(join(dir, sub, "app.sqlite"), "SQLite format 3\0rest");
    }
    await writeFile(join(dir, "site.db"), "SQLite format 3\0rest");
    await writeFile(join(dir, "fake.db"), "{}");
    assertEquals((await findSqlite(dir)).sort(), ["data/app.sqlite", "site.db"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("cms.backend.hosting.backup: dumpExcludes drops the live files and keeps the copies", () => {
  assertEquals(dumpExcludes("/var/www/a.ch", "/dumps/a.ch", ["d[1]/$x.db"]).trim().split("\n"), [
    "/var/www/a.ch/d\\[1\\]/$$x.db",
    "/var/www/a.ch/d\\[1\\]/$$x.db-wal",
    "/var/www/a.ch/d\\[1\\]/$$x.db-shm",
    "/var/www/a.ch/d\\[1\\]/$$x.db-journal",
    "!/dumps/a.ch",
    "!/dumps/a.ch/**",
  ]);
});

test("cms.backend.hosting.backup: databases can be assigned, unassigned ones are flagged", async () => {
  const out = String(await renderOverview(app, statusFixture({
    databases: [{ name: "a_db", size: 10, project: "a.ch" }, { name: "lost_db", size: 20, project: "deleted.ch" }],
  })));
  assertStringIncludes(out, `data-database="a_db"`);
  assertStringIncludes(out, "<option selected>a.ch</option>");
  assertStringIncludes(out, "1 not backed up");
  assertEquals(String(await renderOverview(app, statusFixture())).includes("data-database"), false);
});

test("cms.backend.hosting.backup: projects are backed up daily unless left out", async () => {
  const on = String(await renderOverview(app, statusFixture()));
  assertStringIncludes(on, `data-daily="a.ch" aria-label="Back up daily" checked>`);
  assertEquals(on.includes("not daily"), false);
  const off = String(await renderOverview(app, statusFixture({ skipped: ["a.ch"] })));
  assertStringIncludes(off, `data-daily="a.ch" aria-label="Back up daily">`);
  assertStringIncludes(off, "not daily");
  assertStringIncludes(off, `data-verb=backup data-name="a.ch"`);
});

test("cms.backend.hosting.backup: unconfigured state opens config form and flags missing tools", async () => {
  const out = String(await renderOverview(app, statusFixture({
    configured: false,
    repo: "",
    tools: { restic: null, rclone: null, sqlite3: "3.46.0" },
  })));
  assertStringIncludes(out, "<details open>");
  assertStringIncludes(out, "restic, rclone");
});

test("cms.backend.hosting.backup: missing helper renders a message instead of throwing", async () => {
  const settings = { "cms.backend.hosting.backup": { socket: "/nonexistent/backup.sock" } };
  const out = String(await overview({ app: { t, settings } } as unknown as Node));
  assertStringIncludes(out, "The backup helper does not answer");
});

test("cms.backend.hosting.backup: browser is empty without a snapshot, a message without the helper", async () => {
  const settings = { "cms.backend.hosting.backup": { socket: "/nonexistent/backup.sock" } };
  const node = { app: { t, settings } } as unknown as Node;
  assertEquals(await browser(node), "");
  const out = String(await browser(node, { vars: { id: "11111111aaaaaaaa", name: "a.ch" } }));
  assertStringIncludes(out, "<u2-alert open variant=error>");
  assertStringIncludes(out, `data-snapshots="a.ch"`);
});

// Deno asks net access for a unix socket too, and its random path can't be granted on its own
test("cms.backend.hosting.backup: helper hands out unknown downloads never, restores nothing on an empty selection", {
  skip: (globalThis.Deno?.permissions.querySync({ name: "net" }).state ?? "granted") !== "granted",
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), "backup-test-"));
  const envFile = join(dir, "backup.env");
  await writeFile(envFile, formatEnv({ RESTIC_REPOSITORY: "/nonexistent", RESTIC_PASSWORD: "pw" }));
  const sock = join(dir, "backup.sock");
  const server = await serve(sock, {
    www: dir, units: dir, caddy: dir, archive: dir, envFile, rcloneConf: join(dir, "rclone.conf"), downloads: dir,
    databasesFile: join(dir, "databases.json"), skipFile: join(dir, "skip.json"), dumps: join(dir, "dumps"), self: "ops.example",
  });
  try {
    await assertRejects(() => call(sock, "download", { token: "0123456789abcdef01234567" }), Error, "download expired");
    await assertRejects(() => call(sock, "schedule", { name: "a.ch" }), Error, "daily must be");
    await call(sock, "schedule", { name: "b.ch", daily: false });
    await call(sock, "schedule", { name: "a.ch", daily: false });
    await call(sock, "schedule", { name: "b.ch", daily: true });
    assertEquals(JSON.parse(await readFile(join(dir, "skip.json"), "utf8")), ["a.ch"]);
    await writeFile(join(dir, "a.ch.service"), "");
    await mkdir(join(dir, "a.ch"));
    await assertRejects(() => call(sock, "backup"), Error, "no projects to back up");
    await assertRejects(() => call(sock, "restore", { id: "11111111aaaaaaaa", name: "a.ch", paths: [] }), Error, "nothing selected");
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("cms.backend.hosting.backup: rclone authorize URL, token and callback validation", () => {
  assertEquals(
    parseRcloneAuthUrl("NOTICE: Please go to the following link: http://127.0.0.1:53682/auth?state=abc123\nNOTICE: Waiting"),
    "http://127.0.0.1:53682/auth?state=abc123",
  );
  assertEquals(
    parseRcloneAuthToken('Paste the following --->\n{"access_token":"tok","refresh_token":"ref"}\n<---End paste'),
    '{"access_token":"tok","refresh_token":"ref"}',
  );
  assertEquals(
    validateAuthCallback("http://localhost:53682/?code=xyz&state=abc"),
    "http://127.0.0.1:53682/?code=xyz&state=abc",
  );
  assertThrows(() => validateAuthCallback("https://evil.example/?code=xyz"));
  assertThrows(() => validateAuthCallback("http://127.0.0.1:8080/?code=xyz"));
  assertThrows(() => validateAuthCallback("http://127.0.0.1:53682/?state=abc"));
});

test("cms.backend.hosting.backup: live progress parsing and progress bar rendering", async () => {
  assertEquals(parseBackupProgress(JSON.stringify({
    message_type: "status", percent_done: 0.426, bytes_done: 12000, total_bytes: 28000, files_done: 5, total_files: 12,
  })), { percent: 43, bytesDone: 12000, totalBytes: 28000, filesDone: 5, totalFiles: 12 });
  assertEquals(parseBackupProgress(JSON.stringify({ message_type: "summary" })), null);

  const out = String(await renderOverview(app, statusFixture({
    running: { project: "a.ch", phase: "backup", index: 1, total: 3, percent: 43, bytesDone: 12000, totalBytes: 28000, started: 1 },
  })));
  assertStringIncludes(out, "data-running");
  assertStringIncludes(out, `<progress max=100 value="43"></progress>`);
  assertStringIncludes(out, "<b>a.ch</b> (1/3) — 43 %");
});

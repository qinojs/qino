import { createReadStream } from "node:fs";
import { rm } from "node:fs/promises";
import * as nodePath from "node:path";
import { Readable } from "node:stream";

import { errMsg, getCtx, header, html, Output } from "@qino/qino";
import { call } from "@qino/qino/cms.backend.hosting";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Entry, Snapshot, Status } from "./host/helper.ts";

const socketOf = async (app: App) => String(await app.settings[manifest.name].socket);

/** Stream a file the api dumped (`?download=<token>`), otherwise render the backup panel. */
export async function render(node: Node): Promise<HtmlString> {
  const token = getCtx().req.query.download;
  if (token) {
    const f = await call(await socketOf(node.app), "download", { token }) as { file: string; name: string; size: number; isDir: boolean };
    const stream = createReadStream(f.file);
    stream.on("close", () => rm(f.file, { force: true }).catch(() => {}));
    throw new Output(Readable.toWeb(stream), {
      headers: [
        header.contentDisposition("attachment", f.name),
        ["Content-Type", f.isDir ? "application/x-tar" : "application/octet-stream"],
        ["Content-Length", String(f.size)],
      ],
    });
  }
  return html.async`<div class=u2-flex>
    <div cms-part=overview>${overview(node)}</div>
  </div>`;
}

/** Query the backup helper for full status, or render a card saying it does not answer. */
export async function overview(node: Node, { vars = {} }: { vars?: Record<string, string> } = {}): Promise<HtmlString> {
  const app = node.app;
  const t = app.t;
  const socket = await socketOf(app);
  return call(socket, "status", vars.refresh ? { refresh: true } : {}).then(
    (data) => renderOverview(app, data as Status),
    (e) => html.async`<div class=u2-card>
      <div class=-head><span>${t`Backups`}</span></div>
      <div>${t`The backup helper does not answer`} (<code>${socket}</code>): ${errMsg(e)}</div>
    </div>`,
  );
}

const bytes = (n: number | null | undefined) => n == null ? "–" : html`<u2-bytes>${n}</u2-bytes>`;
/** `state` is one of ok, warn, off (see main.css). */
const badge = (state: string, text: unknown) => html.async`<small class="u2-badge -${state}">${text}</small>`;
const toUnix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export function renderOverview(app: App, s: Status): Promise<HtmlString> {
  const t = app.t;
  const byProject = new Map<string, Snapshot[]>();
  for (const name of s.projects) byProject.set(name, []);
  for (const snap of s.snapshots) byProject.getOrInsertComputed(snap.project, () => []).push(snap);
  const missingTools = Object.entries(s.tools).filter(([, v]) => !v).map(([k]) => k);

  return html.async`<div class=u2-card>
    <div class=-head>
      <span>${t`Projects & Snapshots`}</span>
      ${s.configured ? badge("ok", s.repo) : badge("warn", t`Not configured`)}
      <span class=-actions>
        ${s.configured ? html.async`<button type=button data-verb=backup${s.running ? " disabled" : ""} u2-confirm="${t`Back up all daily projects now and apply retention?`}">${t`Back up all`}</button>
        <button type=button data-verb=forget${s.running ? " disabled" : ""} u2-confirm="${t`Apply retention policy and prune old snapshots?`}">${t`Prune`}</button>
        <button type=button data-verb=check>${t`Check`}</button>` : ""}
        <button type=button data-refresh>${t`Refresh`}</button>
      </span>
    </div>
    ${s.running ? renderProgress(app, s.running) : ""}
    ${!s.running && s.lastRun?.errors.length ? html`<u2-alert open variant=error>${s.lastRun.errors.map((e) => `${e.name}: ${e.error}`).join("\n")}</u2-alert>` : ""}
    ${s.repoError ? html`<u2-alert open variant=error>${s.repoError}</u2-alert>` : ""}
    ${missingTools.length ? html.async`<u2-alert open variant=warning>${t`Missing host tools:`} <code>${missingTools.join(", ")}</code> — ${t`run host/setup.sh as root.`}</u2-alert>` : ""}
    <u2-table><table class="u2-table -projects">
      <thead><tr>
        <th>${t`Project`}
        <th>${t`Daily`}
        <th>${t`Last backup`}
        <th class=-num>${t`Added`}
        <th class=-num>${t`Size`}
        <th>${t`Snapshots`}
        <th>
      <tbody>${[...byProject].map(([name, snaps]) => renderProjectRow(app, name, snaps, s))}
    </table></u2-table>
  </div>
  ${s.databases.length ? renderDatabasesCard(app, s) : ""}
  ${renderConfigCard(app, s)}`;
}

/** MariaDB databases live outside the project directories: each is backed up with the project it is assigned to. */
function renderDatabasesCard(app: App, s: Status) {
  const t = app.t;
  const open = s.databases.filter((d) => !s.projects.includes(d.project)).length;
  return html.async`<div class=u2-card>
    <div class=-head>
      <span>${t`Databases`}</span>
      ${open ? badge("warn", html.async`${open} ${t`not backed up`}`) : badge("ok", t`All assigned`)}
    </div>
    <u2-table><table class=u2-table>
      <thead><tr>
        <th>${t`Database`}
        <th class=-num>${t`Size`}
        <th>${t`Back up with project`}
      <tbody>${s.databases.map((d) => html.async`<tr>
        <td><b>${d.name}</b>${s.skipped.includes(d.project) ? html.async` ${badge("off", t`not daily`)}` : ""}
        <td class=-num>${bytes(d.size)}
        <td><select data-database="${d.name}" aria-label="${t`Back up with project`}">
          <option value="">– ${t`not backed up`} –</option>
          ${s.projects.map((name) => html`<option${name === d.project ? " selected" : ""}>${name}</option>`)}
        </select>`)}
    </table></u2-table>
  </div>`;
}

function renderProjectRow(app: App, name: string, snaps: Snapshot[], s: Status) {
  const t = app.t;
  const latest = snaps[0];
  const isLive = s.projects.includes(name);
  const daily = !s.skipped.includes(name);
  return html.async`<tr>
    <td><b>${name}</b>${!isLive ? html.async` ${badge("off", t`archived`)}` : daily ? "" : html.async` ${badge("off", t`not daily`)}`}
    <td>${isLive ? html.async`<input type=checkbox data-daily="${name}" aria-label="${t`Back up daily`}"${daily ? " checked" : ""}>` : ""}
    <td>${latest?.time ? u2.el.time(toUnix(latest.time)) : "–"}
    <td class=-num>${bytes(latest?.dataAdded)}
    <td class=-num>${bytes(latest?.totalBytes)}
    <td class=-actions>${snaps.length
      ? html.async`<button type=button data-snapshots="${name}">${t`Snapshots`} (${snaps.length})</button>`
      : "–"}
    <td class=-actions>${s.configured && isLive
      ? html.async`<button type=button data-verb=backup data-name="${name}"${s.running ? " disabled" : ""}>${t`Back up`}</button>`
      : ""}`;
}

function renderProgress(app: App, r: NonNullable<Status["running"]>) {
  const t = app.t;
  const label = r.phase === "prune"
    ? t`Pruning old snapshots…`
    : r.phase === "prepare"
      ? html.async`${t`Preparing`} <b>${r.project}</b> (${r.index}/${r.total})…`
      : html.async`${t`Backing up`} <b>${r.project}</b> (${r.index}/${r.total}) — ${r.percent} %`;
  const size = r.totalBytes > 0 ? html` (${bytes(r.bytesDone)} / ${bytes(r.totalBytes)})` : "";
  return html.async`<div class=-progress data-running>
    <div>${label}${size}</div>
    <progress max=100${r.phase === "backup" ? html` value="${r.percent}"` : ""}></progress>
  </div>`;
}

function renderConfigCard(app: App, s: Status) {
  const t = app.t;
  return html.async`<div class=u2-card>
    <div class=-head>
      <span>${t`Storage & Schedule`}</span>
      ${s.timer.active ? badge("ok", t`Daily timer active`) : badge("warn", t`Timer inactive`)}
    </div>
    <u2-table><table class=u2-table>
      <tbody>
        <tr><th>${t`Repository`}<td>${s.repo ? html`<code>${s.repo}</code>` : "–"}
        <tr><th>${t`Retention`}<td>${s.retention.keepDaily}d / ${s.retention.keepWeekly}w / ${s.retention.keepMonthly}m
        <tr><th>${t`Next run`}<td>${s.timer.next ? u2.el.time(s.timer.next) : "–"}
        <tr><th>${t`Last run`}<td>${s.timer.last ? u2.el.time(s.timer.last) : "–"}
        <tr><th>${t`Tools`}<td><code>restic</code> ${s.tools.restic ?? "–"}<br><code>rclone</code> ${s.tools.rclone ?? "–"}<br><code>sqlite3</code> ${s.tools.sqlite3 ?? "–"}
    </table></u2-table>
    <details${!s.configured ? " open" : ""}>
      <summary>${t`Configure target`}</summary>
      <form class=-config data-type=onedrive>
        <label>${t`Storage type`}
          <select name=type>
            <option value=onedrive>OneDrive</option>
            <option value=drive>Google Drive</option>
            <option value=ftp>FTP / FTPS</option>
            <option value=custom>SFTP / S3 / rclone / local</option>
          </select>
        </label>
        <label class=-f-remote>${t`Remote folder`}
          <input name=path value=qino-backups placeholder="qino-backups">
        </label>
        <div class=-f-oauth>
          <div class=-auth-flow>
            <button type=button data-auth-start>${t`Authorize in browser`}</button>
            <div class=-auth-step hidden>
              <p><a target=_blank rel=noopener data-auth-link>${t`Open login page`}</a> — ${t`after signing in, copy the final`} <code>http://127.0.0.1:53682/?code=...</code> ${t`URL from the browser address bar and paste it below:`}</p>
              <div class=-auth-finish>
                <input name=callbackUrl placeholder="http://127.0.0.1:53682/?code=...">
                <button type=button data-auth-finish>${t`Get token`}</button>
              </div>
            </div>
          </div>
          <label>${t`OAuth token (JSON)`}
            <textarea name=token rows=3 placeholder='{"access_token":"...","refresh_token":"..."}'></textarea>
          </label>
          <label class=-f-onedrive>${t`Drive type`}
            <select name=driveType>
              <option value=personal>Personal</option>
              <option value=business>Business</option>
            </select>
          </label>
        </div>
        <div class=-f-ftp>
          <label>${t`Host`}<input name=host placeholder="ftp.example.com"></label>
          <label>${t`Port`}<input name=port type=number value=21></label>
          <label>${t`User`}<input name=user></label>
          <label>${t`Password`}<input name=pass type=password autocomplete=new-password></label>
        </div>
        <div class=-f-custom>
          <label>${t`Repository URL`}<input name=repo placeholder="sftp:user@host:/backups or s3:s3.amazonaws.com/bucket"></label>
          <label>${t`rclone.conf (optional)`}<textarea name=rcloneConfig rows=4></textarea></label>
        </div>
        <label>${t`Encryption password`}
          <input name=password type=password autocomplete=new-password placeholder="${s.configured ? t`Leave empty to keep current` : t`Required — store safely!`}">
        </label>
        <fieldset class=-retention>
          <legend>${t`Keep snapshots`}</legend>
          <label>${t`Daily`}<input name=keepDaily type=number min=1 value="${s.retention.keepDaily}"></label>
          <label>${t`Weekly`}<input name=keepWeekly type=number min=0 value="${s.retention.keepWeekly}"></label>
          <label>${t`Monthly`}<input name=keepMonthly type=number min=0 value="${s.retention.keepMonthly}"></label>
        </fieldset>
        <button>${t`Save & initialize`}</button>
      </form>
    </details>
    ${s.lastLog ? html.async`<details>
      <summary>${t`Last scheduled run log`}</summary>
      <pre class=-log>${s.lastLog}</pre>
    </details>` : ""}
  </div>`;
}

/** All snapshots of one project (`vars`: name), rendered for the modal dialog. */
export async function snapshots(node: Node, { vars = {} }: { vars?: Record<string, string> } = {}): Promise<HtmlString | string> {
  const name = vars.name;
  if (!name) return "";
  const status = await call(await socketOf(node.app), "status")
    .then((res) => res as Status, (e) => new Error(errMsg(e)));
  if (status instanceof Error) return html`<u2-alert open variant=error>${status.message}</u2-alert>`;
  return renderSnapshots(node.app, name, status.snapshots.filter((s) => s.project === name), {
    isSelf: name === status.self,
    canBackup: status.configured && status.projects.includes(name),
    running: !!status.running,
  });
}

export function renderSnapshots(
  app: App,
  name: string,
  snaps: Snapshot[],
  { isSelf = false, canBackup = true, running = false } = {},
): Promise<HtmlString> {
  const t = app.t;
  return html.async`<div class=-head>
      <h3>${name}</h3>
      ${canBackup ? html.async`<span class=-actions>
        <button type=button data-verb=backup data-name="${name}"${running ? " disabled" : ""}>${t`Back up`}</button>
      </span>` : ""}
    </div>
    ${snaps.length ? html.async`<u2-table><table class=u2-table>
      <thead><tr>
        <th>${t`ID`}
        <th>${t`Time`}
        <th class=-num>${t`Added`}
        <th class=-num>${t`Total`}
        <th>
      <tbody>${snaps.map((snap) => html.async`<tr>
        <td><code>${snap.shortId}</code>
        <td>${snap.time ? u2.el.time(toUnix(snap.time)) : "–"}
        <td class=-num>${bytes(snap.dataAdded)}
        <td class=-num>${bytes(snap.totalBytes)}
        <td class=-actions>
          <button type=button data-browse data-id="${snap.id}" data-name="${name}">${t`Browse`}</button>
          ${isSelf ? "" : html.async`<button type=button data-verb=restore data-id="${snap.id}" data-name="${name}" u2-confirm="${t`Restore entire project and its databases from this snapshot? The current state will be archived first.`}">${t`Restore`}</button>`}
          <button type=button data-verb=forget data-id="${snap.id}" u2-confirm="${t`Permanently delete this snapshot?`}">${t`Delete`}</button>`)}
    </table></u2-table>` : html.async`<p>${t`No snapshots yet.`}</p>`}`;
}

/** The files of one project in a snapshot (`vars`: id, name, path), rendered for the modal dialog. */
export async function browser(node: Node, { vars = {} }: { vars?: Record<string, string> } = {}): Promise<HtmlString | string> {
  const { id, name, path } = vars;
  if (!id || !name) return "";
  const t = node.app.t;
  const ls = await call(await socketOf(node.app), "ls", { id, name, path })
    .then((res) => res as { root: string; path: string; databases: string; entries: Entry[] }, (e) => new Error(errMsg(e)));
  if (ls instanceof Error) {
    return html.async`<div class=-head>
      <button type=button data-snapshots="${name}">← ${t`Snapshots`}</button>
      <h3>${name}</h3>
    </div>
    <u2-alert open variant=error>${ls.message}</u2-alert>`;
  }
  const at = (p: string) => html`data-id="${id}" data-name="${name}" data-path="${p}"`;
  const rel = ls.path === ls.root ? "/" : ls.path.slice(ls.root.length);
  return html.async`<div class=-head>
      <button type=button data-snapshots="${name}">← ${t`Snapshots`}</button>
      <span><b>${name}</b> <code>${id.slice(0, 8)}</code> <code>${rel}</code></span>
      <span class=-actions>
        ${ls.path !== ls.root ? html`<button type=button data-browse ${at(nodePath.dirname(ls.path))}>..</button>` : ""}
        ${ls.root === ls.databases
          ? html.async`<button type=button data-browse ${at("")}>${t`Files`}</button>`
          : html.async`<button type=button data-browse ${at(ls.databases)}>${t`Databases`}</button>`}
        <button type=button data-download data-dir ${at(ls.path)}>${t`Download folder (.tar)`}</button>
        <button type=button data-restore-selected ${at(ls.path)} u2-confirm="${t`Restore the selected files and folders? Current files will be archived first.`}">${t`Restore selected`}</button>
      </span>
    </div>
    ${ls.entries.length ? html.async`<u2-table><table class=u2-table>
      <thead><tr>
        <th>
        <th>${t`Name`}
        <th class=-num>${t`Size`}
        <th>
      <tbody>${ls.entries.map((e) => html.async`<tr>
        <td><input type=checkbox value="${e.path}" aria-label="${e.name}">
        <td>${e.type === "dir" ? html`<button type=button class=u2-unstyle data-browse ${at(e.path)}>📁 ${e.name}/</button>` : e.name}
        <td class=-num>${e.type === "dir" ? "–" : bytes(e.size)}
        <td class=-actions><button type=button data-download ${e.type === "dir" ? "data-dir" : ""} ${at(e.path)}>${t`Download`}</button>`)}
    </table></u2-table>` : html.async`<p>${t`Empty folder.`}</p>`}`;
}

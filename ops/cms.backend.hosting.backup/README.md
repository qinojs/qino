# cms.backend.hosting.backup

Deduplicated, client-side encrypted offsite backups for all projects managed by `cms.backend.hosting`, with
per-project snapshots, selective file/folder restore and downloads.

Built on **`restic`** (block-level deduplication, zstd compression, encryption, retention) and **`rclone`**
(OneDrive, Google Drive, FTP/FTPS, SFTP, S3, WebDAV and 70+ other backends).

## How projects are backed up

- **Caches are excluded:** Each Qino hosting template ships a `.backupignore` excluding `cache/`,
  `node_modules/`, `.git/` and live SQLite files (passed via `--exclude-file`). `restic` also runs with
  `--exclude-caches`, so any directory carrying a standard `CACHEDIR.TAG` is skipped too.
- **Consistent SQLite backups:** If a project contains a `backup.sh`, the helper invokes it as the project
  user with `prepare` before the snapshot, `cleanup` after, and `restore` after a restore. The Qino hosting
  templates ship a `backup.sh` that creates a block-stable online copy via `sqlite3 ".backup ..."` and
  replaces the database cleanly on restore.
- **Complete per project:** Each snapshot includes `/var/www/<name>` plus its systemd unit and Caddy site
  file, tagged `project:<name>`.

## Root helper & schedule

Like `cms.backend.hosting`, the managing Qino instance never runs as root. [host/helper.ts](host/helper.ts)
answers a fixed set of verbs on `/run/qino-hosting-backup/backup.sock` (readable only by the managing
instance's group). Destructive and configuration verbs (`restore`, `forget`, `configure`) and downloads
require a fresh passkey (step-up). Talking to the socket goes through `call` of `cms.backend.hosting`.

```sh
sh host/setup.sh <managing instance>   # as root, on every update again
```

[host/setup.sh](host/setup.sh) installs `restic`, `rclone` and `sqlite3`, copies the helper to
`/usr/local/lib/qino-hosting-backup/`, starts `qino-hosting-backup.service` and enables
`qino-hosting-backup.timer` (daily at 02:30 with retention pruning).

Credentials live root-only in `/etc/qino-hosting/backup.env` and `/etc/qino-hosting/rclone.conf` (`0600`),
and can be configured directly from the backend panel (step-up protected).

## Selective restore & downloads

From any snapshot, click **Browse** to inspect directories and files inside the snapshot (`restic ls`),
download individual files or folders (`.tar` via `restic dump`), or select specific files/folders
(e.g. only `data/app.sqlite.backup` or `data/core/file`) to restore. Before any restore, the project's unit
is stopped and the current directory is archived to `/var/backups/qino-hosting/<name>-pre-restore-<time>/`.

A restore writes the snapshot's files back over the project; files created since stay, as do the excluded
ones (`node_modules/`, `.git/`, ...), so the project still runs afterwards.

A download is dumped by the helper first (step-up); the page then streams it once by the returned token
(`?download=<token>`), which expires after 5 minutes.

#!/bin/sh
# Sets up a server for cms.backend.hosting.backup, again on every update: installs restic, rclone,
# sqlite3, the root helper and the daily backup timer. Run as root from here:
#   sh setup.sh <managing instance>
set -eu
manager=$1
cd "$(dirname "$0")"

if command -v apt-get >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get -qy install restic rclone sqlite3 bzip2 curl
elif command -v dnf >/dev/null; then
  dnf -qy install restic rclone sqlite bzip2 curl
fi

# restic >= 0.17 writes snapshot summaries (added/total size); upgrade distro packages older than that
minor=$(restic version 2>/dev/null | sed -n 's/^restic 0\.\([0-9]*\)\..*/\1/p')
if [ -z "$minor" ] || [ "$minor" -lt 17 ]; then
  arch=$(uname -m)
  case "$arch" in x86_64) arch=amd64 ;; aarch64) arch=arm64 ;; esac
  ver=$(curl -fsSL https://api.github.com/repos/restic/restic/releases/latest | sed -n 's/.*"tag_name": *"v\([^"]*\)".*/\1/p')
  curl -fsSL "https://github.com/restic/restic/releases/download/v${ver}/restic_${ver}_linux_${arch}.bz2" | bunzip2 > /usr/local/bin/restic
  chmod 755 /usr/local/bin/restic
fi

lib=/usr/local/lib/qino-hosting-backup
mkdir -p $lib /etc/qino-hosting
cp helper.ts $lib/
chown -R root: $lib && chmod -R go-w $lib

sed "s/<manager>/$manager/" qino-hosting-backup.service > /etc/systemd/system/qino-hosting-backup.service
sed "s/<manager>/$manager/" qino-hosting-backup-run.service > /etc/systemd/system/qino-hosting-backup-run.service
cp qino-hosting-backup.timer /etc/systemd/system/qino-hosting-backup.timer

systemctl daemon-reload
systemctl enable qino-hosting-backup
systemctl restart qino-hosting-backup
systemctl enable --now qino-hosting-backup.timer

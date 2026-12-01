#!/bin/sh
# Sets up a server for cms.backend.hosting.backup, again on every update: installs restic, rclone,
# sqlite3, the root helper and the daily backup timer. Run as root from here:
#   sh setup.sh <managing instance>
set -eu
manager=$1
cd "$(dirname "$0")"

if command -v apt-get >/dev/null; then
  DEBIAN_FRONTEND=noninteractive apt-get -qy install restic rclone sqlite3
elif command -v dnf >/dev/null; then
  dnf -qy install restic rclone sqlite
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

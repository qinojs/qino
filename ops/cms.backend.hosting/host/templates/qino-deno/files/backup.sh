#!/bin/sh
# Optional backup lifecycle hook invoked by cms.backend.hosting.backup as the project user.
set -eu
case "${1:-}" in
  prepare) [ -f data/app.sqlite ] && sqlite3 data/app.sqlite ".backup data/app.sqlite.backup" || true ;;
  cleanup) rm -f data/app.sqlite.backup ;;
  restore) [ -f data/app.sqlite.backup ] && rm -f data/app.sqlite-wal data/app.sqlite-shm && mv -f data/app.sqlite.backup data/app.sqlite || true ;;
esac

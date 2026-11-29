#!/bin/bash
# /usr/local/sbin/bbs-backup.sh - nightly archive of the BBS to the WD drive (cron, 03:00).
# Fixed 25 Nov 2026: /usr/local/www/html (the 126 GB OS/2 collection, now covered by
# html-rsync-backup) is NOT archived any more; free-space check; partial files are
# cleaned up; an archive over MAX_BYTES is refused instead of kept.
set -eu
BACKUP_DIR="/mnt/wd-drive/backups/bbs-archives"
DATE=$(date +%Y-%m-%d_%H%M)
OUT="${BACKUP_DIR}/bbs_backup_${DATE}.tar.gz"
PARTIAL="${OUT}.partial"
TMP_DIR=$(mktemp -d /tmp/bbs-backup-XXXXXX)
MIN_FREE=$((5 * 1024 * 1024 * 1024))     # need 5 GiB free on the drive
MAX_BYTES=$((2 * 1024 * 1024 * 1024))    # the real archive is ~100 MB; refuse anything over 2 GiB
cleanup() {
    rm -rf "$TMP_DIR"
    rm -f "$PARTIAL"
}
trap cleanup EXIT
if ! mountpoint -q /mnt/wd-drive; then
    echo "ERROR: /mnt/wd-drive is not mounted. Aborting backup." >&2
    exit 1
fi
mkdir -p "$BACKUP_DIR"
avail=$(df --output=avail -B1 "$BACKUP_DIR" | tail -n 1 | tr -d ' ')
if [ "$avail" -lt "$MIN_FREE" ]; then
    echo "ERROR: only $((avail / 1073741824)) GiB free on the backup drive (need 5). Aborting backup." >&2
    exit 1
fi
# MariaDB was removed with SMF (17 Nov 2026); dump it only if it comes back.
if command -v mariadb-dump >/dev/null 2>&1; then
    mariadb-dump --single-transaction --routines --triggers --all-databases > "${TMP_DIR}/mariadb_${DATE}.sql"
fi
if [ -d /opt/abbs/data ]; then
    for dbfile in /opt/abbs/data/*.db; do
        [ -e "$dbfile" ] || continue
        base=$(basename "$dbfile" .db)
        sqlite3 "$dbfile" ".backup '${TMP_DIR}/sqlite_${base}_${DATE}.db'"
    done
fi
# ABBS (the live site): consistent online copy of its database, plus uploads and settings below.
ABBS_DB=/usr/local/www/node-app/data/abbs.sqlite
if [ -f "$ABBS_DB" ]; then
    sqlite3 "$ABBS_DB" ".backup '${TMP_DIR}/abbs_sqlite_${DATE}.sqlite'"
    sqlite3 "${TMP_DIR}/abbs_sqlite_${DATE}.sqlite" "PRAGMA integrity_check;" | grep -qx ok
fi
# Only paths that exist: a missing folder must not fail the backup.
# usr/local/www/html is deliberately NOT here (see the header).
PATHS=""
for p in opt/dosbox-x/drivec opt/abbs etc/nginx \
         usr/local/www/node-app/data/uploads etc/abbs.env etc/systemd/system/abbs.service etc/letsencrypt; do
    if [ -e "/$p" ]; then PATHS="$PATHS $p"; else echo "note: /$p not present, skipped"; fi
done
tar -czf "$PARTIAL" -C "$TMP_DIR" . -C / $PATHS
size=$(stat -c %s "$PARTIAL")
if [ "$size" -gt "$MAX_BYTES" ]; then
    echo "ERROR: the archive is $((size / 1048576)) MB, over the $((MAX_BYTES / 1048576)) MB limit - something large has been added to the backup list. Archive discarded." >&2
    exit 1
fi
mv "$PARTIAL" "$OUT"
find "$BACKUP_DIR" -name "bbs_backup_*.tar.gz" -type f -mtime +14 -delete
find "$BACKUP_DIR" -name "bbs_backup_*.partial" -type f -mtime +1 -delete
echo "BBS archive backup completed successfully: ${OUT} ($((size / 1048576)) MB)"

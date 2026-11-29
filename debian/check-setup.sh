#!/usr/bin/env bash
# All American BBS - read-only check of the live server (nginx on the same machine).
# Run on the Debian machine:   sudo bash check-setup.sh
# It CHANGES NOTHING; it prints PASS / WARN / FAIL for each thing it checks, then a summary.
# Paste the whole output if anything is not PASS.
#
# This is the nginx edition (30 Nov 2026): program in /usr/local/www/node-app, the app on
# 127.0.0.1:3100 behind nginx, the three backup timers and the external WD drive.
# The earlier Apache-on-another-PC edition is kept as check-setup-apache-old.sh.

set -u
APP=/usr/local/www/node-app
ENVFILE=/etc/abbs.env
SVC=abbs
NODE=/usr/local/bin/node
NGINX_SITE=/etc/nginx/sites-enabled/webserver
DB_BACKUPS=/var/backups/abbs
WD=/mnt/wd-drive
MAX_AGE_MIN=2160   # a nightly backup older than 36 hours is a problem

pass=0; warn=0; fail=0
ok()   { printf '  PASS  %s\n' "$1"; pass=$((pass+1)); }
wrn()  { printf '  WARN  %s\n' "$1"; warn=$((warn+1)); }
bad()  { printf '  FAIL  %s\n' "$1"; fail=$((fail+1)); }
section() { printf '\n%s\n' "$1"; }

if [ "$(id -u)" -ne 0 ]; then echo "Run this with sudo (it needs to read the firewall and service state)."; exit 2; fi

# Newest file matching a find pattern in a directory: prints "<age in minutes> <name>" or nothing.
newest() {
  dir=$1; pat=$2
  f=$(find "$dir" -maxdepth 1 -type f -name "$pat" -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -n 1 | cut -d' ' -f2-)
  [ -n "$f" ] || return 1
  age=$(( ( $(date +%s) - $(stat -c %Y "$f") ) / 60 ))
  printf '%s %s\n' "$age" "$f"
}

section "The machine"
. /etc/os-release 2>/dev/null
if [ "${ID:-}" = "debian" ] && [ "${VERSION_ID:-}" = "12" ]; then ok "Debian 12 (bookworm)"; else wrn "this is ${PRETTY_NAME:-unknown}, not Debian 12"; fi
if [ "$(uname -m)" = "x86_64" ]; then ok "64-bit Intel/AMD (x86_64)"; else wrn "CPU is $(uname -m): better-sqlite3 may need build tools instead of a prebuilt binary"; fi
sync_state=$(timedatectl show -p NTPSynchronized --value 2>/dev/null)
if [ "$sync_state" = "yes" ]; then ok "clock is synchronised (the app's daily limits and seasons use UTC dates)"; else wrn "clock is NOT synchronised (timedatectl): daily limits could roll over at the wrong moment"; fi
root_use=$(df --output=pcent / | tail -1 | tr -d ' %')
if [ "${root_use:-0}" -ge 90 ]; then bad "the system disk is ${root_use}% full (a full disk stopped the 25 Nov backup)"
elif [ "${root_use:-0}" -ge 80 ]; then wrn "the system disk is ${root_use}% full"
else ok "the system disk is ${root_use}% full"; fi

section "Node.js"
if [ -x "$NODE" ]; then
  major=$("$NODE" -p 'process.versions.node.split(".")[0]' 2>/dev/null)
  case "$major" in 22|24) ok "Node $("$NODE" -v) at $NODE";; *) bad "Node $("$NODE" -v) is not 22 or 24";; esac
else bad "$NODE is missing (abbs.service runs it)"; fi

section "The application files"
if getent passwd abbs >/dev/null; then
  shell=$(getent passwd abbs | cut -d: -f7)
  case "$shell" in */nologin|*/false) ok "service user 'abbs' exists and cannot log in";; *) wrn "user 'abbs' has a login shell ($shell); it should be /usr/sbin/nologin";; esac
else bad "service user 'abbs' does not exist"; fi
[ -f "$APP/dist/server.js" ] && ok "$APP/dist/server.js is present" || bad "$APP/dist/server.js is missing"
[ -f "$APP/public/index.html" ] && ok "$APP/public/index.html is present" || bad "$APP/public/index.html is missing"
for f in node_modules/@xterm/xterm/lib/xterm.js node_modules/@xterm/addon-fit/lib/addon-fit.js node_modules/@xterm/addon-canvas/lib/addon-canvas.js; do
  [ -f "$APP/$f" ] && ok "$f is installed" || bad "$f is missing (run: cd $APP && sudo npm ci --omit=dev)"
done
for old in xterm xterm-addon-fit xterm-addon-canvas; do
  [ -d "$APP/node_modules/$old" ] && wrn "the old package node_modules/$old is still installed (npm ci should have removed it)"
done
if [ -d "$APP/data" ]; then
  own=$(stat -c '%U' "$APP/data"); mode=$(stat -c '%a' "$APP/data")
  [ "$own" = "abbs" ] && ok "$APP/data is owned by abbs (mode $mode)" || bad "$APP/data is owned by $own, it must be abbs (sudo chown -R abbs:abbs $APP/data)"
  if [ "${mode:2:1}" != "0" ]; then wrn "$APP/data is mode $mode: anyone on the machine can read the database; use 750 or tighter (chmod 750)"; fi
  other=$(find "$APP/data" ! -user abbs 2>/dev/null | head -3 | tr '\n' ' ')
  [ -z "$other" ] && ok "everything under data/ belongs to abbs" || bad "files under data/ not owned by abbs: $other (an admin tool was run as root? use: sudo -u abbs node ...)"
else bad "$APP/data does not exist"; fi
if [ -d "$APP/dist" ]; then
  [ "$(stat -c '%U' "$APP/dist")" = "root" ] && ok "the program files are owned by root (the service cannot alter its own code)" || wrn "$APP/dist is not owned by root: the service could modify its own code"
fi
if [ -d "$APP/node_modules/better-sqlite3" ] && [ -x "$NODE" ]; then
  (cd "$APP" && sudo -u abbs "$NODE" -e "require('better-sqlite3');" >/dev/null 2>&1) && ok "the database module loads as the service user" || bad "better-sqlite3 does not load as abbs (try: cd $APP && sudo npm rebuild better-sqlite3)"
fi

section "Settings (/etc/abbs.env)"
HOST=""; PORT=""; TP=""; BP="unset"
if [ -f "$ENVFILE" ]; then
  HOST=$(grep -E '^HOST=' "$ENVFILE" | tail -1 | cut -d= -f2-); PORT=$(grep -E '^PORT=' "$ENVFILE" | tail -1 | cut -d= -f2-)
  TP=$(grep -E '^TRUST_PROXY=' "$ENVFILE" | tail -1 | cut -d= -f2-)
  grep -qE '^BASE_PATH=' "$ENVFILE" && BP=$(grep -E '^BASE_PATH=' "$ENVFILE" | tail -1 | cut -d= -f2-)
  ORIGINS=$(grep -E '^ALLOWED_ORIGINS=' "$ENVFILE" | tail -1 | cut -d= -f2-)
  ok "$ENVFILE exists"
  [ "$HOST" = "127.0.0.1" ] && ok "HOST=127.0.0.1 (only this machine can reach the app)" || bad "HOST is '${HOST:-not set}', it should be 127.0.0.1 (nginx is on this machine)"
  [ -n "$PORT" ] && ok "PORT=$PORT" || { PORT=3100; bad "PORT is not set (the live setup uses 3100)"; }
  [ "$TP" = "1" ] && ok "TRUST_PROXY=1" || bad "TRUST_PROXY is not 1 (behind nginx it must be, or every visitor looks like one person)"
  if [ "$BP" = "unset" ]; then wrn "BASE_PATH is not set (the live site serves from the root: BASE_PATH= with nothing after it)"; BP=""
  elif [ -z "$BP" ]; then ok "BASE_PATH is empty (the BBS is the whole site)"
  else wrn "BASE_PATH=$BP (the live site uses the root, so BASE_PATH should be empty)"; fi
  case "$ORIGINS" in
    *https://www.bbssupersite.com*https://bbssupersite.com*|*https://bbssupersite.com*https://www.bbssupersite.com*) ok "ALLOWED_ORIGINS lists both the www and bare site names";;
    "") bad "ALLOWED_ORIGINS is not set: the terminal's WebSocket would be refused";;
    *) wrn "ALLOWED_ORIGINS=$ORIGINS (expected both https://www.bbssupersite.com and https://bbssupersite.com)";;
  esac
  perm=$(stat -c '%a' "$ENVFILE"); [ "${perm:2:1}" = "0" ] && ok "$ENVFILE is not world-readable" || wrn "$ENVFILE is mode $perm (chmod 640)"
else bad "$ENVFILE does not exist"; fi

section "The service"
if systemctl cat "$SVC" >/dev/null 2>&1; then
  systemctl is-enabled "$SVC" >/dev/null 2>&1 && ok "abbs is enabled (starts at boot)" || bad "abbs is not enabled (systemctl enable abbs)"
  if systemctl is-active "$SVC" >/dev/null 2>&1; then ok "abbs is running"; else bad "abbs is not running (journalctl -u abbs -n 30)"; fi
  if journalctl -u "$SVC" -n 200 --no-pager 2>/dev/null | grep -q 'PROXY SETUP PROBLEM'; then bad "the log shows PROXY SETUP PROBLEM: $(journalctl -u "$SVC" -n 200 --no-pager | grep 'PROXY SETUP PROBLEM' | tail -1 | cut -c1-200)"; else ok "no PROXY SETUP PROBLEM in the recent log"; fi
else bad "abbs.service is not installed in /etc/systemd/system"; fi
if command -v curl >/dev/null 2>&1; then
  out=$(curl -fsS --max-time 5 "http://127.0.0.1:${PORT:-3100}${BP}/health" 2>&1)
  case "$out" in *'"status":"ok"'*) ok "health check answers: $out";; *) bad "health check failed: $out";; esac
fi
if ! command -v ss >/dev/null 2>&1; then
  wrn "cannot check which interface port ${PORT:-3100} is bound to: 'ss' is not installed (apt install iproute2)"
else
  listen=$(ss -ltnH "sport = :${PORT:-3100}" 2>/dev/null | awk '{print $4}' | tr '\n' ' ')
  case "$listen" in
    "") wrn "nothing is listening on port ${PORT:-3100} (is the service running?)";;
    *0.0.0.0:*|*\*:*|*\[::\]:*) bad "port ${PORT:-3100} is open on EVERY interface ($listen); it should be only 127.0.0.1";;
    *127.0.0.1:*) ok "port ${PORT:-3100} is bound only to 127.0.0.1";;
    *) wrn "port ${PORT:-3100} is listening on: $listen";;
  esac
fi

section "nginx (the public front door)"
if command -v nginx >/dev/null 2>&1; then
  systemctl is-active nginx >/dev/null 2>&1 && ok "nginx is running" || bad "nginx is not running"
  nginx -t >/dev/null 2>&1 && ok "nginx's configuration test passes" || bad "nginx -t reports a problem (run it by hand to see it)"
  if [ -f "$NGINX_SITE" ]; then
    grep -qE "proxy_pass[[:space:]]+http://127\.0\.0\.1:${PORT:-3100}" "$NGINX_SITE" && ok "the site config forwards to 127.0.0.1:${PORT:-3100}" || wrn "no proxy_pass to 127.0.0.1:${PORT:-3100} found in $NGINX_SITE"
    hsts=$(grep -E 'Strict-Transport-Security' "$NGINX_SITE" | head -1 | grep -oE 'max-age=[0-9]+')
    if [ -n "$hsts" ]; then ok "HSTS is set ($hsts)"; else wrn "no Strict-Transport-Security header found in $NGINX_SITE"; fi
  else wrn "$NGINX_SITE not found"; fi
  if command -v curl >/dev/null 2>&1; then
    out=$(curl -fsSk --max-time 8 --resolve "www.bbssupersite.com:443:127.0.0.1" "https://www.bbssupersite.com${BP}/health" 2>&1)
    case "$out" in *'"status":"ok"'*) ok "the site answers over HTTPS through nginx: $out";; *) bad "HTTPS through nginx failed: $out";; esac
  fi
else bad "nginx is not installed"; fi

section "Firewall (ufw)"
if command -v ufw >/dev/null 2>&1; then
  st=$(ufw status 2>/dev/null)
  if echo "$st" | grep -q '^Status: active'; then
    ok "ufw is active"
    if echo "$st" | grep -E "^${PORT:-3100}(/tcp)?[[:space:]]+ALLOW" >/dev/null; then bad "port ${PORT:-3100} (the app itself) is open in the firewall: only nginx should reach it, on 127.0.0.1"; else ok "the app's port ${PORT:-3100} is not opened in the firewall"; fi
    echo "$st" | grep -Eq '^(Nginx Full|443(/tcp)?)[[:space:]]+ALLOW' && ok "web traffic (HTTPS) is allowed" || bad "no rule allows HTTPS (Nginx Full or 443)"
    echo "$st" | grep -Eq '^(OpenSSH|22(/tcp)?)[[:space:]]+ALLOW' && ok "SSH is allowed" || wrn "no SSH rule: if you are connected by SSH, check you will not be locked out"
    # Open to the whole internet BY DESIGN: 6464 (telnet to the BBS) and 3389 (remote desktop).
    others=$(echo "$st" | grep -E 'ALLOW' | grep -E 'Anywhere' | grep -v '(v6)' | awk '{print $1}' | grep -vE '^(OpenSSH|Nginx|Full|22(/tcp)?|80(/tcp)?|443(/tcp)?|6464(/tcp)?|3389(/tcp)?)$' | sort -u | tr '\n' ' ')
    if [ -n "$others" ]; then wrn "also open to ANYONE on the internet: $others (not on the expected list: SSH, web, 6464 telnet, 3389 remote desktop)"; else ok "only the expected ports are open to the whole internet (SSH, web, 6464 telnet, 3389 remote desktop)"; fi
  else bad "ufw is not active (ufw enable, after allowing SSH first)"; fi
else bad "ufw is not installed"; fi

section "Backups"
for t in abbs-backup.timer abbs-offsite-backup.timer html-rsync-backup.timer; do
  if systemctl is-enabled "$t" >/dev/null 2>&1 && systemctl is-active "$t" >/dev/null 2>&1; then ok "$t is enabled and active (next: $(systemctl show "$t" -p NextElapseUSecRealtime --value 2>/dev/null))"; else bad "$t is not enabled and active"; fi
done
if r=$(newest "$DB_BACKUPS" 'abbs-*.sqlite'); then
  age=${r%% *}; [ "$age" -le "$MAX_AGE_MIN" ] && ok "newest database backup is $((age/60)) h old: $(basename "${r#* }")" || bad "newest database backup is $((age/60)) h old (the 02:30 backup has stopped?)"
else bad "no database backups found in $DB_BACKUPS"; fi
if mountpoint -q "$WD"; then
  ok "$WD (the external drive) is mounted"
  avail=$(df --output=avail -B1 "$WD" | tail -1 | tr -d ' ')
  [ "${avail:-0}" -ge 5368709120 ] && ok "the drive has $((avail/1073741824)) GiB free" || wrn "the drive has only $((avail/1048576)) MiB free (the offsite backup needs at least 1 GiB)"
  if r=$(newest "$WD/backups/abbs/files" 'abbs-files-*.tar.gz'); then
    age=${r%% *}; [ "$age" -le "$MAX_AGE_MIN" ] && ok "newest offsite files archive is $((age/60)) h old ($(du -h "${r#* }" | cut -f1))" || bad "newest offsite files archive is $((age/60)) h old (the 03:00 offsite backup has stopped?)"
  else bad "no offsite files archive found in $WD/backups/abbs/files"; fi
  if r=$(newest "$WD/backups/bbs-archives" '*'); then
    age=${r%% *}; [ "$age" -le "$MAX_AGE_MIN" ] && ok "newest bbs-archives file is $((age/60)) h old" || wrn "newest bbs-archives file is $((age/60)) h old (root cron bbs-backup.sh at 03:00)"
  else wrn "nothing found in $WD/backups/bbs-archives"; fi
  if r=$(newest "$WD/backups/abbs/db" 'abbs-*.sqlite'); then
    age=${r%% *}; [ "$age" -le "$MAX_AGE_MIN" ] && ok "newest database copy on the drive is $((age/60)) h old" || bad "newest database copy on the drive is $((age/60)) h old"
  else bad "no database copies on the drive in $WD/backups/abbs/db"; fi
else bad "$WD is not mounted (the offsite backups write nowhere; a missing drive leaves an empty folder)"; fi

section "Logs"
cfg=$(systemd-analyze cat-config systemd/journald.conf 2>/dev/null | grep -E '^(Storage|MaxRetentionSec)=' | tr '\n' ' ')
case "$cfg" in *Storage=persistent*) ok "journald keeps logs across reboots";; *) wrn "journald is not set to Storage=persistent: logs are lost at reboot";; esac
case "$cfg" in *MaxRetentionSec=30day*|*MaxRetentionSec=1month*|*MaxRetentionSec=4week*) ok "journald deletes logs after 30 days (matches the privacy notice)";; *) wrn "journald has no 30-day limit ($cfg): connection addresses are logged and the privacy notice promises 30 days";; esac

section "Security upkeep"
dpkg -s unattended-upgrades >/dev/null 2>&1 && ok "unattended-upgrades is installed (Debian security updates apply by themselves)" || wrn "unattended-upgrades is not installed: install it, or update by hand regularly"
sshd_cfg=$(sshd -T 2>/dev/null)
echo "$sshd_cfg" | grep -q '^permitrootlogin yes' && wrn "SSH allows root login with a password (set PermitRootLogin no)"
# SSH password logins are allowed BY CHOICE (decided 30 Nov 2026): reported, not warned about.
echo "$sshd_cfg" | grep -q '^passwordauthentication yes' && ok "SSH allows password logins (accepted by choice)"
for d in /opt/abbs-old-*; do
  [ -e "$d" ] && wrn "$d is still on disk (the pre-move copy: delete it with sudo rm -r once you no longer need it)"
done

printf '\n%d passed, %d warnings, %d failed.\n' "$pass" "$warn" "$fail"
[ "$fail" -eq 0 ]

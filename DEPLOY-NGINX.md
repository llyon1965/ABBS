# All American BBS 128 on Debian + nginx — runbook for https://www.bbssupersite.com/

**Status: matches the live server as of 29 Nov 2026 (v1.0.0, Pet Me font deployed).** This file replaces
`DEPLOY.md` (older Apache edition) and `nginx-abbs.conf` (superseded). The full live nginx site is
`nginx-webserver.conf`.

```
Browser --HTTPS--> nginx (Debian, :443, certbot) --+--> ABBS on 127.0.0.1:3100      everything at /
                                                   +--> /OS2/ and /CBM/ (files + PHP-FPM 8.2)
```
ABBS listens on loopback only, so port 3100 is never reachable from the network. nginx serves static
files and PHP only for `/OS2/` and `/CBM/`; every other URL is forwarded to ABBS. Nothing else in
`/usr/local/www/html` is public.

## 1. Where things live

| What | Where |
|---|---|
| Program (root-owned, not writable by ABBS) | `/usr/local/www/node-app` (`dist/`, `public/`, `package.json`, `node_modules/`) |
| Database + uploads (owned by `abbs`, mode 750) | `/usr/local/www/node-app/data` (`abbs.sqlite`, `uploads/`) |
| Settings | `/etc/abbs.env` (root:abbs, 640) |
| Service | `abbs.service` (user `abbs`, ProtectSystem=strict, writes only to `data/`) |
| Node | `/usr/local/bin/node` v22.14.0 |
| nginx site | `/etc/nginx/sites-enabled/webserver` (copy in `nginx-webserver.conf`) |
| OS/2 + CBM collection | `/usr/local/www/html/OS2`, `/CBM` (~135 GB, disk `/dev/sda1` mounted at `/usr`) |
| Admin tools | `sudo -u abbs abbs-admin ...`, `abbs-dbweb`, manual `~/abbs-admin/MANUAL.txt` |

`/etc/abbs.env`: `HOST=127.0.0.1`, `PORT=3100`, `BASE_PATH=` (empty = site root; if the line is missing
the app falls back to `/abbs`), `TRUST_PROXY=1`,
`ALLOWED_ORIGINS=https://www.bbssupersite.com,https://bbssupersite.com`.
Visitor address: nginx sets `X-Forwarded-For $remote_addr` (replacing, never appending), and the app
trusts the last entry only.

## 2. Updating (the routine you will use most)

On the Windows PC (everything on drive D:, never C:):
```
cd D:\claude\C128\abbs
npm run check-all                      # must pass (hd-check + add-file checks)
.\deploy-package.bat D:\abbs-package
tar -czf D:\abbs-package.tgz -C D:\abbs-package .
scp D:\abbs-package.tgz YOUR_USER@YOUR_SERVER_IP:/tmp/
```
On Debian:
```
sudo systemctl stop abbs
sudo tar --no-same-owner --no-same-permissions -xzf /tmp/abbs-package.tgz -C /usr/local/www/node-app
cd /usr/local/www/node-app
sudo chown -R root:root dist public package.json package-lock.json
sudo find dist public -type d -exec chmod 755 {} +
sudo find dist public -type f -exec chmod 644 {} +
sudo chmod 644 package.json package-lock.json
sudo env "PATH=$PATH" npm ci --omit=dev          # only if package-lock.json changed
sudo systemctl start abbs
systemctl status abbs --no-pager | head -5
curl -s http://127.0.0.1:3100/health             # {"status":"ok","basePath":""}
rm /tmp/abbs-package.tgz
```
Notes:
- Archives made on Windows carry world-writable permissions. `--no-same-permissions` plus the
  `find`/`chmod` lines fix that; anyone able to write to `dist/` could change code that runs as `abbs`.
- Never leave the package in `/usr/local/www/html` (use `/tmp`).
- Never use `--dev-seed` on the live server. `data/` is never in the package, so an update keeps all data.
- After a visible change (like the font), hard-refresh the browser (Ctrl+F5).

**Shortcut when only ONE compiled file changed** (for example a screen-text change in `session.ts`).
The server runs `dist/*.js`, never the `.ts` source, so build first and copy the `.js`:
```
npm run check-all
npm run build
scp dist\session.js YOUR_USER@YOUR_SERVER_IP:/tmp/session.js
```
then on Debian:
```
sudo install -o root -g root -m 644 /tmp/session.js /usr/local/www/node-app/dist/session.js
sudo systemctl restart abbs
rm /tmp/session.js
```
`install` sets owner and permissions in one step. Use the full routine above if `package.json` or
`package-lock.json` changed (the server then needs `npm ci --omit=dev`, for example when a library such as
`@xterm/addon-canvas` is added). A change only in `public/` can be copied the same way into `.../public/`.

## 3. First-time install (if you ever rebuild the machine)

```
sudo useradd --system --home-dir /usr/local/www/node-app --shell /usr/sbin/nologin abbs
sudo install -d -o root -g root -m 755 /usr/local/www/node-app
sudo install -d -o abbs -g abbs -m 750 /usr/local/www/node-app/data
```
Then extract the package, `npm ci --omit=dev` and fix permissions as in section 2, and:
```
sudo cp /tmp/debian/abbs-nginx.env.example /etc/abbs.env
sudo chown root:abbs /etc/abbs.env && sudo chmod 640 /etc/abbs.env
sudo -u abbs bash -c 'set -a; . /etc/abbs.env; set +a; cd /usr/local/www/node-app && /usr/local/bin/node dist/server.js'
```
Copy the SYSOP password it prints once, Ctrl+C, then:
```
sudo cp /tmp/debian/abbs-nginx.service /etc/systemd/system/abbs.service
sudo systemctl daemon-reload && sudo systemctl enable --now abbs
```
If `better-sqlite3` will not load: `sudo apt install -y build-essential python3 && sudo env "PATH=$PATH" npm rebuild better-sqlite3`.

## 4. nginx

The live file is `nginx-webserver.conf`. Key points:
- `/OS2/` and `/CBM/`: files from `/usr/local/www/html`, PHP via `php8.2-fpm`, dot-files denied,
  `client_max_body_size 11m`.
- `location /`: `proxy_pass http://127.0.0.1:3100`, WebSocket upgrade headers, `X-Forwarded-For $remote_addr`,
  `X-Forwarded-Proto $scheme`, `proxy_hide_header X-Powered-By`, 11 MB uploads, 3600 s timeouts.
- `server_tokens off`; HTTP on :80 returns 404 apart from certbot's redirect to HTTPS.
- **HSTS** `Strict-Transport-Security "max-age=300"`. Raise in stages: 604800 after a day with no problems,
  31536000 after a clean week. No `includeSubDomains` or `preload` unless every subdomain has working HTTPS.
  Change it with `sudoedit /etc/nginx/sites-enabled/webserver`, then `sudo nginx -t && sudo systemctl reload nginx`.
- Do not add `add_header Content-Security-Policy` in nginx: the app sends its own and two copies can break the terminal.
- Certificates: `sudo certbot renew --dry-run` must succeed (last checked 25 Nov 2026).

## 5. Verify after any change

1. `https://www.bbssupersite.com/` shows the terminal in the Pet Me font and the status bar says connected.
2. `journalctl -u abbs -n 50 --no-pager` shows `Client connected from <real address>`, not `127.0.0.1`.
   `PROXY SETUP PROBLEM` means `X-Forwarded-For` is missing from the nginx block.
3. `http://YOUR_SERVER_IP:3100/health` from another device must fail.
4. These must NOT load: `/data/abbs.sqlite`, `/package.json`, `/src/server.ts`, `/dist/server.js`, `/.env`.
   These must load: `/vendor/xterm.js`, `/fonts/PetMe1282Y.ttf`.
5. Press V in the BBS: credits include the Pet Me / Kreative Software line.
6. Upload a small file, then one over 10 MB (expect the app's size message, not an nginx 413 page).
7. `sudo systemctl stop abbs` gives nginx 502; `start` brings it back; `sudo reboot` brings everything back.

## 6. Backups (all running since 29 Nov 2026)

| Time | Job | Destination |
|---|---|---|
| 02:30 | `abbs-backup.timer`: consistent database copy, 14 kept | `/var/backups/abbs` |
| 03:00 | root cron `/usr/local/sbin/bbs-backup.sh` (log `/var/log/bbs-backup.log`) | `/mnt/wd-drive/backups/bbs-archives` |
| 03:00 | `abbs-offsite-backup.timer`: database copies + files archive (~24 MB) | `/mnt/wd-drive/backups/abbs` |
| 04:30 | `html-rsync-backup.timer`: rsync mirror of `/usr/local/www/html` (deleted files kept 30 days in `deleted/`) | `/mnt/wd-drive/backups/html-mirror/current` |

(Each systemd timer has a small random offset of a few minutes.)
- The WD drive is NTFS mounted at `/mnt/wd-drive` (no permissions, owners or symlinks). Every script checks
  `mountpoint -q` first and does nothing if the drive is missing.
- The 135 GB OS/2 collection is mirrored with `rsync -rt`, **never tarred** (tarring it filled the drive in Nov 2026).
- Check: `systemctl list-timers | grep -E "abbs|html-rsync"`, `tail -20 /var/log/bbs-backup.log`,
  `df -h /mnt/wd-drive`, `journalctl -u abbs-offsite-backup.service -n 15 --no-pager`.
- Verify the mirror: `rsync -rtn --delete --itemize-changes /usr/local/www/html/ /mnt/wd-drive/backups/html-mirror/current/ | head`
  (no output = identical).
- Restore rehearsal (do it once): copy a database backup to a scratch folder and open it with
  `sqlite3 FILE "select count(*) from users;"`.
- Restore for real: `sudo systemctl stop abbs`, copy the chosen backup over `data/abbs.sqlite`
  (delete `abbs.sqlite-wal` and `-shm` first), `sudo chown abbs:abbs` it, `sudo systemctl start abbs`.

## 7. Logs: keep 30 days

The privacy notice promises 30 days. nginx logs visitor addresses; Debian's default is about 14 days.
Check `grep -nE "rotate|daily|weekly|monthly" /etc/logrotate.d/nginx`, set `daily` and `rotate 30`,
then dry-run with `sudo logrotate -d /etc/logrotate.d/nginx`. The app's own database rows and the
systemd journal are covered by the retention settings in the app.

## 8. Admin cheat sheet

```
sudo -u abbs abbs-admin help                 # boards, areas, texts, users
sudo -u abbs abbs-admin text edit news       # News text (file bases and message areas also via abbs-admin)
ssh -L 8080:127.0.0.1:8080 YOUR_USER@YOUR_SERVER_IP   # then run abbs-dbweb; browse http://127.0.0.1:8080
```
Full details: `~/abbs-admin/MANUAL.txt` on the server.

## 9. Rollback

Restore the nginx file from its `.bak`, `sudo nginx -t && sudo systemctl reload nginx`. For a bad program
update, re-extract the previous package (keep the last one on the PC) and repeat section 2.

## 10. Note on this copy

This runbook describes one real installation. Replace `YOUR_USER` and `YOUR_SERVER_IP`, the domain
`bbssupersite.com`, and the paths and backup drive with your own. Give the server a fixed address
(a DHCP reservation in the router) so it never changes.

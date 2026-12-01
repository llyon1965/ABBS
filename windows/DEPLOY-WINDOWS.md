# Running the BBS on Windows

The BBS is plain Node.js and runs on Windows as well as Linux. This is the Windows counterpart of
`DEPLOY-NGINX.md` (which describes Debian with nginx).

**Status, read this first.** The program itself runs on Windows: it is developed on Windows with
`npm run dev`. The steps below for running it as an always-on **server** (scheduled task, Caddy,
firewall, backups) were written from how the Linux install works and have **not been tested on a
Windows server** by the author. Treat them as a careful starting point, run
`windows\check-setup.ps1` as you go, and fix anything that differs on your machine.

Everything here lives in the `windows\` folder of the app:

| File | What it is |
|---|---|
| `run-abbs.cmd` | Starts the BBS with your settings (edit it). |
| `install-abbs-task.ps1` | Registers the "ABBS" scheduled task: start at boot, restart on failure. |
| `install-backup-task.ps1` | Registers the nightly database and uploads backup. |
| `check-setup.ps1` | Read-only report on whether the setup looks right. |
| `Caddyfile.example` | HTTPS in front of the BBS with Caddy. |

## 1. What you need

- Windows 10/11 or Windows Server 2019 or newer, 64-bit.
- **Node.js 22 LTS** (https://nodejs.org, or `winget install OpenJS.NodeJS.LTS`). The database module
  (`better-sqlite3`) comes with ready-made Windows files, so no compiler is needed.
- A name for the site pointing at this machine, and ports 80 and 443 forwarded to it, **if** you want
  it reachable from the internet over HTTPS. For trying it out on one PC none of that is needed.

## 2. Install and build

In a normal PowerShell, in the folder you keep the app in (here `C:\abbs`):

```
cd C:\abbs
npm ci
npm run build
```

(Or unpack a package made by `deploy-package.bat` and run `npm ci --omit=dev`.)

To try it on this PC right now, with two test accounts (`SYSOP`/`sysop123`, `TESTER`/`tester123`
- for local testing only, never on a real server):

```
npm run dev
```

and open http://localhost:3000/abbs/ .

## 3. Settings

Open `windows\run-abbs.cmd` in a text editor and set:

- `ALLOWED_ORIGINS` to your own site name (exact, `https`, no trailing slash).
- `PORT` if 3100 is taken.
- Leave `HOST=127.0.0.1` and `TRUST_PROXY=1` when a reverse proxy (step 6) sits in front.
- `BASE_PATH=/` serves the BBS as the whole site. **On Windows write the single slash**: an empty
  `set BASE_PATH=` deletes the setting and the BBS would then appear under `/abbs/`.

No passwords or secrets belong in this file.

## 4. A restricted account and folder permissions

Run the BBS as a plain, non-administrator account, not as an administrator and not as SYSTEM.
Create one (an example, in an Administrator PowerShell):

```
$pw = Read-Host -AsSecureString "Password for the abbs account"
New-LocalUser -Name abbs -Password $pw -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires
```

Let it write only where it must (the `data` and `logs` folders) and read the rest:

```
icacls C:\abbs /inheritance:r /grant:r "Administrators:(OI)(CI)F" "SYSTEM:(OI)(CI)F" "abbs:(OI)(CI)RX"
New-Item -ItemType Directory -Force C:\abbs\data, C:\abbs\logs | Out-Null
icacls C:\abbs\data /grant "abbs:(OI)(CI)M"
icacls C:\abbs\logs /grant "abbs:(OI)(CI)M"
```

The `data` folder holds the database, uploads and backups: keep everyone else out of it.

## 5. Run it as a service (scheduled task)

First run it once by hand to see it work and to read the SYSOP password. A real first start creates the
SYSOP account and prints a random password **once**:

```
cmd /c windows\run-abbs.cmd
```

Leave that window, open `C:\abbs\logs\abbs.log` in another, note the SYSOP password, log in and
**change it at once**. Stop with Ctrl+C. Then, from an Administrator PowerShell in the app folder:

```
.\windows\install-abbs-task.ps1
Start-ScheduledTask -TaskName ABBS
.\windows\check-setup.ps1
```

The script asks for the account to run as (the `abbs` account from step 4). The task starts at boot and
restarts the BBS up to 5 times, a minute apart, if it stops. The log is `logs\abbs.log`.

Windows must let that account run tasks without being logged on ("Log on as a batch job"); normally a
new local account already can. If the task will not start, check Task Scheduler > ABBS > History and
`logs\abbs.log`.

## 6. HTTPS in front (Caddy)

The BBS speaks plain HTTP on 127.0.0.1 only. For the internet put a reverse proxy in front that
handles HTTPS and WebSockets. Caddy is the least work (it gets and renews the certificate by itself):

```
winget install CaddyServer.Caddy
```

Copy `windows\Caddyfile.example` to `Caddyfile`, put your own site name in it, and run
`caddy run --config Caddyfile` to test. To start it at boot, register a second scheduled task the same way
(program `caddy.exe`, arguments `run --config "C:\caddy\Caddyfile"`, trigger "at startup"), or use a
service wrapper of your choice. IIS with URL Rewrite and Application Request Routing, or nginx for
Windows, work too; whichever you use, it must pass WebSocket (`Upgrade`) requests and add the
`X-Forwarded-For` header (Caddy does both by default). A proxy on the same machine is trusted
automatically, which is why `TRUST_PROXY=1` needs nothing more.

## 7. Windows Firewall

Open only the proxy's ports, never the BBS port:

```
New-NetFirewallRule -DisplayName "HTTP (Caddy)"  -Direction Inbound -Protocol TCP -LocalPort 80  -Action Allow
New-NetFirewallRule -DisplayName "HTTPS (Caddy)" -Direction Inbound -Protocol TCP -LocalPort 443 -Action Allow
```

`check-setup.ps1` warns if a rule opens port 3100.

## 8. Backups

```
.\windows\install-backup-task.ps1 -BackupDir E:\abbs-backups
Start-ScheduledTask -TaskName ABBS-backup
```

Use a **different disk** for the backups. Each night the database is copied safely while the BBS runs
(the newest 14 are kept) and the uploaded files are copied across. Look in the backup folder after the
test run. A backup that has never been restored is only a hope: copy one to another PC and start the BBS
from it once to be sure.

## 9. Updating

```
Stop-ScheduledTask -TaskName ABBS
# replace the app files (leave the data and logs folders alone), then:
cd C:\abbs
npm ci
npm run build
Start-ScheduledTask -TaskName ABBS
.\windows\check-setup.ps1
```

Take a backup first (`Start-ScheduledTask -TaskName ABBS-backup`).

## 10. Where it differs from the Linux install

- No systemd sandboxing: the protection is the restricted account and the folder permissions above.
- `setup-check` is `windows\check-setup.ps1`; the Debian `check-setup.sh` and the files in `debian\` are
  Linux only.
- Scheduled tasks stand in for the systemd service and timers.
- The off-site rsync backup scripts are Linux only; copy the backup folder with your own tool.

## Troubleshooting

- **Nothing answers:** `Get-ScheduledTaskInfo -TaskName ABBS`, then read `logs\abbs.log`.
- **Page loads but the terminal never connects:** `ALLOWED_ORIGINS` does not exactly match the address in
  the browser (https, same spelling, no trailing slash), or the proxy is not passing WebSockets.
- **The BBS is at `/abbs/` instead of the site root:** `BASE_PATH` is empty or missing in `run-abbs.cmd`;
  it must be `set BASE_PATH=/`.
- **Everyone is locked out after a few bad logins:** the app is not seeing real visitor addresses; check the
  proxy adds `X-Forwarded-For` and `TRUST_PROXY=1` is set.

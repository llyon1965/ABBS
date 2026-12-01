@echo off
rem Starts the All American BBS. This is the file the "ABBS" scheduled task runs (see DEPLOY-WINDOWS.md).
rem Edit the settings below, then restart the task. No passwords or secrets belong in this file.
rem
rem It must stay in the "windows" folder inside the app folder: it works out the app folder from its own location.

cd /d "%~dp0.."

rem Listen on THIS machine only. The reverse proxy (Caddy, IIS, nginx) on the same machine is the only
rem thing that talks to the app, so nothing else on the network can reach the port.
set HOST=127.0.0.1
set PORT=3100

rem Where the BBS is mounted. "/" means the BBS is the whole site (https://bbs.example.com/).
rem NOTE: on Windows write a single slash. An empty "set BASE_PATH=" would DELETE the setting, and the
rem app would then use its default of /abbs. To serve under /abbs/ instead, write: set BASE_PATH=/abbs
set BASE_PATH=/

rem The app sits behind a reverse proxy on this same machine, which is trusted automatically.
rem Leave TRUST_PROXY=1 when there is a proxy in front; remove the line if you browse straight to the app.
set TRUST_PROXY=1

rem The page origins allowed to open the terminal's WebSocket: exact, https, no trailing slash.
rem Use your own name(s). For local testing without HTTPS use: set ALLOWED_ORIGINS=http://localhost:3100
set ALLOWED_ORIGINS=https://bbs.example.com

if not exist logs mkdir logs
echo [%date% %time%] starting >> logs\abbs.log
node dist\server.js >> logs\abbs.log 2>&1
echo [%date% %time%] stopped (exit code %errorlevel%) >> logs\abbs.log

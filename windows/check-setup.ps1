# Read-only check of a Windows install of the BBS (the Windows counterpart of debian/check-setup.sh).
# It changes nothing. Run from a PowerShell in the app folder:   .\windows\check-setup.ps1
# Optional: -Port 3100 -BasePath "" (use -BasePath "/abbs" if you serve under /abbs/).
# Not tested by the author on a Windows server.

param(
    [string]$AppDir = (Split-Path -Parent $PSScriptRoot),
    [int]$Port = 3100,
    [string]$BasePath = "",
    [string]$BackupTask = "ABBS-backup",
    [string]$AppTask = "ABBS"
)

$script:problems = 0
function Ok($m)   { Write-Host "  OK    $m" -ForegroundColor Green }
function Warn($m) { Write-Host "  WARN  $m" -ForegroundColor Yellow; $script:problems++ }
function Bad($m)  { Write-Host "  FAIL  $m" -ForegroundColor Red;    $script:problems++ }

Write-Host "All American BBS - Windows setup check ($AppDir)"

Write-Host "`nNode.js"
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Bad "node is not on the PATH" }
else {
    $v = (& node --version).TrimStart("v")
    if ([int]($v.Split(".")[0]) -ge 22) { Ok "Node $v" } else { Warn "Node $v - the BBS is built and tested on Node 22" }
}

Write-Host "`nFiles"
if (Test-Path (Join-Path $AppDir "dist\server.js")) { Ok "dist\server.js (built)" } else { Bad "dist\server.js is missing - run: npm run build" }
if (Test-Path (Join-Path $AppDir "node_modules\better-sqlite3")) { Ok "dependencies installed" } else { Bad "node_modules is missing - run: npm ci --omit=dev" }
if (Test-Path (Join-Path $AppDir "data\abbs.sqlite")) { Ok "database data\abbs.sqlite exists" } else { Warn "no database yet (created at the first start)" }
if (Test-Path (Join-Path $AppDir "windows\run-abbs.cmd")) {
    $cmd = Get-Content (Join-Path $AppDir "windows\run-abbs.cmd") -Raw
    if ($cmd -match "ALLOWED_ORIGINS=https://bbs\.example\.com") { Warn "run-abbs.cmd still has the example ALLOWED_ORIGINS (bbs.example.com)" }
    if ($cmd -match "(?m)^\s*set BASE_PATH=\s*$") { Bad "run-abbs.cmd has an EMPTY BASE_PATH, which Windows deletes: write 'set BASE_PATH=/'" }
}

Write-Host "`nScheduled tasks"
foreach ($t in @($AppTask, $BackupTask)) {
    $task = Get-ScheduledTask -TaskName $t -ErrorAction SilentlyContinue
    if (-not $task) { if ($t -eq $AppTask) { Bad "task '$t' is not registered" } else { Warn "task '$t' is not registered (no nightly backup)" }; continue }
    $info = Get-ScheduledTaskInfo -TaskName $t
    Ok "task '$t' is $($task.State); last run $($info.LastRunTime); last result $($info.LastTaskResult)"
}

Write-Host "`nListening"
$listen = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
if (-not $listen) { Bad "nothing is listening on port $Port (is the ABBS task running? see logs\abbs.log)" }
else {
    $addrs = @($listen | Select-Object -ExpandProperty LocalAddress | Sort-Object -Unique)
    if (($addrs | Where-Object { $_ -notin @("127.0.0.1", "::1") }).Count -gt 0) { Warn "port $Port listens on $($addrs -join ', ') - with a reverse proxy it should be 127.0.0.1 only (HOST in run-abbs.cmd)" }
    else { Ok "port $Port listens on $($addrs -join ', ') only" }
    try {
        $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 4 -Uri "http://127.0.0.1:$Port$BasePath/health"
        Ok "health check answered $($r.StatusCode)"
    } catch { Warn "no answer from http://127.0.0.1:$Port$BasePath/health ($($_.Exception.Message))" }
}

Write-Host "`nFirewall"
try {
    $open = Get-NetFirewallRule -Direction Inbound -Enabled True -Action Allow -ErrorAction Stop |
        Where-Object { ($_ | Get-NetFirewallPortFilter).LocalPort -contains "$Port" }
    if ($open) { Warn "an inbound firewall rule allows port $Port ($($open.DisplayName -join ', ')) - only 80/443 should be open to the network" }
    else { Ok "no inbound rule opens port $Port" }
} catch { Warn "could not read the firewall rules (run as Administrator to check)" }

Write-Host "`nBackups"
$bk = Get-ScheduledTask -TaskName $BackupTask -ErrorAction SilentlyContinue
if ($bk) {
    $arg = ($bk.Actions | Select-Object -First 1).Arguments
    if ($arg -match '--dir="?([^" ]+)"?') {
        $dir = $Matches[1]
        $latest = Get-ChildItem -Path $dir -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
        if (-not $latest) { Warn "no backup files in $dir yet" }
        elseif ($latest.LastWriteTime -lt (Get-Date).AddDays(-2)) { Warn "newest backup is $($latest.LastWriteTime) ($dir)" }
        else { Ok "newest backup $($latest.Name) at $($latest.LastWriteTime)" }
    }
}

Write-Host ""
if ($script:problems -eq 0) { Write-Host "Everything checked looks right." -ForegroundColor Green }
else { Write-Host "$($script:problems) item(s) need a look (see above)." -ForegroundColor Yellow }

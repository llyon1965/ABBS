# Registers the "ABBS" scheduled task: starts the BBS when Windows starts, restarts it if it stops.
# Run once, from an ADMINISTRATOR PowerShell, in the app folder:   .\windows\install-abbs-task.ps1
# Not tested by the author on a Windows server - read DEPLOY-WINDOWS.md first.

#Requires -RunAsAdministrator
param(
    [string]$TaskName = "ABBS",
    [string]$AppDir = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference = "Stop"

$runner = Join-Path $AppDir "windows\run-abbs.cmd"
if (-not (Test-Path $runner)) { throw "Cannot find $runner" }
if (-not (Test-Path (Join-Path $AppDir "dist\server.js"))) { throw "dist\server.js is missing - run: npm run build" }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is not on the PATH - install Node 22 first" }

$cred = Get-Credential -Message "Account the BBS should run as: a standard (non-administrator) account that owns $AppDir"

$action   = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$runner`"" -WorkingDirectory $AppDir
$trigger  = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
    -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null

Write-Host "Task '$TaskName' registered. Start it now with:  Start-ScheduledTask -TaskName $TaskName"
Write-Host "Its log is $AppDir\logs\abbs.log"

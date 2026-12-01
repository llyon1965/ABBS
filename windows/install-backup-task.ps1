# Registers the "ABBS-backup" scheduled task: a nightly consistent copy of the database (keeping the newest
# 14 by default) plus a copy of the uploaded files. Run from an ADMINISTRATOR PowerShell in the app folder:
#     .\windows\install-backup-task.ps1 -BackupDir E:\abbs-backups
# Prefer a DIFFERENT DISK for -BackupDir. Not tested by the author on a Windows server.

#Requires -RunAsAdministrator
param(
    [Parameter(Mandatory = $true)][string]$BackupDir,
    [int]$Keep = 14,
    [string]$At = "02:30",
    [string]$TaskName = "ABBS-backup",
    [string]$AppDir = (Split-Path -Parent $PSScriptRoot)
)
$ErrorActionPreference = "Stop"

if (-not (Test-Path (Join-Path $AppDir "dist\backupRun.js"))) { throw "dist\backupRun.js is missing - run: npm run build" }
$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }

$cred = Get-Credential -Message "Account the backup should run as (the same account as the BBS, or one that can read $AppDir\data)"

# 1. the database (consistent online copy)   2. the uploaded files (copied, never deleted from the backup)
$dbAction = New-ScheduledTaskAction -Execute $node -Argument "dist\backupRun.js --dir=`"$BackupDir`" --keep=$Keep" -WorkingDirectory $AppDir
$upAction = New-ScheduledTaskAction -Execute "robocopy.exe" -Argument "`"$AppDir\data\uploads`" `"$BackupDir\uploads`" /E /R:1 /W:1 /NFL /NDL /NJH /NJS"

$trigger  = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action @($dbAction, $upAction) -Trigger $trigger -Settings $settings `
    -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Limited -Force | Out-Null

Write-Host "Task '$TaskName' registered: daily at $At to $BackupDir (keeping $Keep database backups)."
Write-Host "Test it now with:  Start-ScheduledTask -TaskName $TaskName   then look in $BackupDir"
Write-Host "(robocopy reports success with exit codes below 8; Task Scheduler may show 1 after copying new files - that is fine.)"

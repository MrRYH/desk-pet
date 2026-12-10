# Sync the Electron runtime to a pure-ASCII path.
#
# Why: this project lives under a path containing non-ASCII characters (Chinese).
# Windows Shell_NotifyIcon fails silently when electron.exe sits on such a path,
# so the tray icon never appears in the notification area. Launching electron from
# %LOCALAPPDATA%\deskpet-runtime works around it.
#
# Run this after `npm install` / after upgrading electron:
#   powershell -ExecutionPolicy Bypass -File scripts\sync-electron-runtime.ps1

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'node_modules\electron\dist'
$dst  = Join-Path $env:LOCALAPPDATA 'deskpet-runtime'

if (-not (Test-Path $src)) {
  throw "electron dist not found: $src (run npm install first)"
}
if (-not (Test-Path $dst)) {
  New-Item -ItemType Directory -Path $dst | Out-Null
}

Write-Host "syncing $src -> $dst"
robocopy $src $dst /E /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) {
  throw "robocopy failed with exit code $LASTEXITCODE"
}

# junction on a pure-ASCII path pointing at the project dir, so the launcher
# can cd into an ASCII path instead of embedding the Chinese path in a .cmd
$appLink = Join-Path $env:LOCALAPPDATA 'deskpet-app'
if (-not (Test-Path $appLink)) {
  cmd /c mklink /J "$appLink" "$root" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "failed to create junction $appLink -> $root" }
  Write-Host "junction created: $appLink -> $root"
} else {
  $item = Get-Item $appLink -Force
  if (-not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
    Write-Warning "$appLink exists but is not a junction; launcher may fail"
  }
}

# keep a launcher copy on the ASCII path too (scheduled task points at it)
$launcher = Join-Path $root 'start-windows.cmd'
if (Test-Path $launcher) {
  Copy-Item $launcher (Join-Path $dst 'start.cmd') -Force
  Write-Host "launcher copied -> $(Join-Path $dst 'start.cmd')"
}

$exe = Join-Path $dst 'electron.exe'
if (-not (Test-Path $exe)) {
  throw "sync finished but electron.exe is missing at $exe"
}
Write-Host "done: $exe"

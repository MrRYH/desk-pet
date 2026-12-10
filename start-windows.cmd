@echo off
rem ---------------------------------------------------------------
rem Launch Desktop Pet on Windows.
rem
rem WHY THIS SCRIPT EXISTS:
rem   The project lives on a path containing non-ASCII characters
rem   (Chinese). When electron.exe itself sits on such a path, Windows
rem   Shell_NotifyIcon silently fails to register the tray icon: the
rem   Tray object is created, the icon data is valid, but nothing shows
rem   up in the notification area (tray.getBounds() returns 0,0,0,0).
rem
rem   Workaround:
rem     1. a copy of electron.exe lives on a pure-ASCII path
rem        (%LOCALAPPDATA%\deskpet-runtime), and
rem     2. the app directory is reached through a junction on a
rem        pure-ASCII path (%LOCALAPPDATA%\deskpet-app) so neither the
rem        exe path nor the command line carries non-ASCII text.
rem
rem   Both are created by scripts\sync-electron-runtime.ps1.
rem ---------------------------------------------------------------
set "RUNTIME=%LOCALAPPDATA%\deskpet-runtime"
set "APPDIR=%LOCALAPPDATA%\deskpet-app"

if not exist "%RUNTIME%\electron.exe" goto no_runtime
if not exist "%APPDIR%\package.json" goto no_appdir

cd /d "%APPDIR%"
if errorlevel 1 goto no_appdir
set ELECTRON_DISABLE_SECURITY_WARNINGS=true
start "" "%RUNTIME%\electron.exe" . --no-sandbox
echo started %date% %time% >> "%APPDIR%\logs\app_task.log"
exit /b 0

:no_runtime
echo [ERROR] ASCII electron runtime not found at "%RUNTIME%"
echo Run once:  powershell -ExecutionPolicy Bypass -File scripts\sync-electron-runtime.ps1
pause
exit /b 1

:no_appdir
echo [ERROR] app directory junction not found at "%APPDIR%"
echo Run once:  powershell -ExecutionPolicy Bypass -File scripts\sync-electron-runtime.ps1
pause
exit /b 1

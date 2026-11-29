@echo off
rem Builds the app and writes a DEPLOYMENT PACKAGE to the folder given as the
rem first argument (e.g. a shared network folder). Run it on the DEV machine.
rem
rem It writes ONLY what production needs: dist\, public\, package.json and
rem package-lock.json. It deliberately does NOT include data\ (the dev
rem database, with its well-known test logins) or node_modules\ (production
rem installs its own, so the native SQLite module matches production's Node).
rem
rem Usage:   deploy-package.bat \\SERVER\share\abbs-deploy
rem     or:  deploy-package.bat Z:\abbs-deploy

cd /d "%~dp0"
if "%~1"=="" (echo Usage: deploy-package.bat DESTINATION_FOLDER & exit /b 1)

call npm run build
if errorlevel 1 (echo BUILD FAILED - package not written. & exit /b 1)

if exist "%~1\dist" rmdir /s /q "%~1\dist"
if exist "%~1\public" rmdir /s /q "%~1\public"

robocopy dist "%~1\dist" /E /NFL /NDL /NJH /NJS >nul
robocopy public "%~1\public" /E /NFL /NDL /NJH /NJS >nul
copy /y package.json "%~1\" >nul
copy /y package-lock.json "%~1\" >nul

echo Package written to %~1

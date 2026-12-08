@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

where git >nul 2>nul
if errorlevel 1 (
  echo [ERROR] git not found. Install Git from https://git-scm.com/ and try again.
  pause
  exit /b 1
)

set CHANGED=
for /f %%i in ('git status --porcelain') do set CHANGED=1

set HASUP=
git rev-parse --abbrev-ref --symbolic-full-name @{u} >nul 2>nul
if not errorlevel 1 set HASUP=1

set AHEAD=
if defined HASUP (
  for /f %%i in ('git log @{u}..HEAD --oneline') do set AHEAD=1
)

if not defined CHANGED if not defined AHEAD if defined HASUP (
  echo.
  echo Nothing to update - no changes and nothing to push.
  echo.
  pause
  exit /b 0
)

if defined CHANGED (
  echo.
  echo === Changed files ===
  git status --short
  echo.

  set MSG=%~1
  if "!MSG!"=="" (
    rem ASCII-only timestamp, so the commit message never gets garbled
    set STAMP=
    for /f "delims=" %%i in ('powershell -NoProfile -Command "Get-Date -Format 'yyyy-MM-dd HH:mm'" 2^>nul') do set STAMP=%%i
    if "!STAMP!"=="" set STAMP=latest
    set MSG=Update !STAMP!
  )

  echo === Commit ===
  git add -A
  git commit -m "!MSG!"
  if errorlevel 1 (
    echo.
    echo [ERROR] Commit failed.
    pause
    exit /b 1
  )
) else (
  echo.
  echo === No new changes, but there are commits not pushed yet ===
)

echo.
echo === Push to GitHub ===
if defined HASUP (
  git push
) else (
  git push -u origin HEAD
)
if errorlevel 1 (
  echo.
  echo [ERROR] Push failed. Check your network or GitHub login.
  echo Fix the problem, then run:  git push
  pause
  exit /b 1
)

echo.
echo === Done ===
if defined CHANGED echo Updated: !MSG!
echo.
pause

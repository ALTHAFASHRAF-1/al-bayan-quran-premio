@echo off
title Al-Bayan Qur'an Premio Server
cd /d "%~dp0"
set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found! Please install Node.js LTS.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing server dependencies...
  call npm install
)

echo.
echo Starting Al-Bayan Qur'an Premio website...
echo Open in browser: http://localhost:3000
echo.
start "" "http://localhost:3000"
node server.js
pause

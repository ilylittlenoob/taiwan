@echo off
if not exist "%~dp0game\server.ps1" (
  echo Please extract the whole ZIP first, then run this file again.
  pause
  exit /b 1
)
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0game\server.ps1"
if errorlevel 1 pause

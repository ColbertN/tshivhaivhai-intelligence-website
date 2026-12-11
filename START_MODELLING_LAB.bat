@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0START_WEBSITE.ps1" -Modelling
endlocal

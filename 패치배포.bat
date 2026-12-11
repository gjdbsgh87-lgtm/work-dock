@echo off
chcp 65001 > nul
powershell -ExecutionPolicy Bypass -File "%~dp0update.ps1"
pause

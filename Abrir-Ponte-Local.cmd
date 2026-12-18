@echo off
powershell.exe -NoLogo -NoProfile -File "%~dp0Abrir-Ponte-Local.ps1"
if errorlevel 1 pause

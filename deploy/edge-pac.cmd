@echo off
rem Server PAC cho Edge (polymarket.com qua Squid tren VPS). Chay tu Git Bash hoac PowerShell:
rem   ./deploy/edge-pac.cmd status|start|stop|restart|run|enable|disable|policy|build
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0edge-pac\edge-pac.ps1" %*

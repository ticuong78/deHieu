@echo off
rem Polymarket PAC Server (polymarket.com qua Squid tren VPS). Chay tu Git Bash hoac PowerShell:
rem   ./deploy/polymarket-pac-server.cmd start -Browser edge,chrome
rem   ./deploy/polymarket-pac-server.cmd status|stop|restart|run|configure|unconfigure|browsers|enable|disable|build
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0polymarket-pac-server\polymarket-pac-server.ps1" %*

@echo off
title MYSTIC FALLS - web server
cd /d "%~dp0"
echo Starting the shared office server...
echo Keep this window open while people are using the office.
echo.
"C:\Program Files\nodejs\node.exe" server.js
echo.
echo Server stopped. Press any key to close.
pause >nul

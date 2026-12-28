@echo off
setlocal
title Stop DarsVoice
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] Node.js was not found in PATH.
    exit /b 1
)
node "%~dp0scripts\launcher.mjs" stop
exit /b %errorlevel%

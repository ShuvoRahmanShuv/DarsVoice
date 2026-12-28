@echo off
setlocal
title DarsVoice V1.1 Launcher
echo.
echo  ============================================================
echo    DarsVoice V1.1 - Islamic Lecture Real-Time Voice Translator
echo    $0 Forever (Local URL: http://127.0.0.1:3000)
echo  ============================================================
echo.
where node >nul 2>nul
if errorlevel 1 (
    echo  [ERROR] Node.js was not found in PATH. Install Node.js 20+ from https://nodejs.org
    pause
    exit /b 1
)
node "%~dp0scripts\launcher.mjs" start %*
if errorlevel 1 (
    echo.
    echo  [ERROR] DarsVoice failed to start. See messages above.
    pause
    exit /b 1
)
exit /b 0

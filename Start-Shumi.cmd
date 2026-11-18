@echo off
cd /d "%~dp0"
echo Shumi Book Studio
echo Open http://127.0.0.1:4317 in your browser.
echo Keep this window open while using the studio. Press Ctrl+C to stop.
node server.mjs
pause

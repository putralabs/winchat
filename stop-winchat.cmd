@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  py -3 "%~dp0scripts\stop-winchat.py"
) else (
  python "%~dp0scripts\stop-winchat.py"
)
if errorlevel 1 pause
endlocal

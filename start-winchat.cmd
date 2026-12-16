@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  py -3 "%~dp0scripts\start-winchat.py" %*
) else (
  python "%~dp0scripts\start-winchat.py" %*
)
if errorlevel 1 pause
endlocal

@echo off
setlocal
cd /d "%~dp0"
title MCT - Medical coding tool

if not exist ".venv\Scripts\python.exe" (
  echo Setting up MCT for the first time. This takes about a minute.
  python -m venv .venv || goto :fail
  ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -q -r requirements.txt || goto :fail
)

".venv\Scripts\python.exe" server.py --open
goto :eof

:fail
echo.
echo Setup did not finish. Check that Python 3.10 or newer is installed and the internet is reachable, then run start.bat again.
pause

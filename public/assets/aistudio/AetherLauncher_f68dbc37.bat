@echo off
setlocal
title Aether Executive Intelligence System

set "ROOT=%~dp0"
set "MAIN=%ROOT%main.py"
set "VENV_PY=%ROOT%.venv\Scripts\python.exe"
set "VENV_PYW=%ROOT%.venv\Scripts\pythonw.exe"
set "PY="
set "PYW="

cd /d "%ROOT%"

if exist "%VENV_PY%" set "PY=%VENV_PY%"
if exist "%VENV_PYW%" set "PYW=%VENV_PYW%"

if not defined PY (
    where python >nul 2>nul
    if %errorlevel% equ 0 (
        set "PY=python"
        set "PYW=pythonw.exe"
    )
)

if not defined PY (
    echo [Aether] Python was not found.
    echo [Aether] Create a local .venv in this folder or install Python 3.12+, then relaunch.
    pause
    exit /b 1
)

if not defined PYW set "PYW=%PY%"

:: Silent dependency check for the desktop runtime
%PY% -c "import PySide6, requests" >nul 2>nul
if %errorlevel% neq 0 (
    echo [Aether] Installing core desktop dependencies...
    %PY% -m pip install PySide6 requests
    if %errorlevel% neq 0 (
        echo [Aether] Dependency installation failed.
        pause
        exit /b 1
    )
)

:: Fast preflight compile check so launch catches syntax issues early
%PY% -m py_compile "%MAIN%" "%ROOT%aether\brain.py" "%ROOT%aether\memory.py" "%ROOT%aether\ui\main_window.py" 2>nul
if %errorlevel% neq 0 (
    echo [Aether] Preflight failed. Run "python -m py_compile main.py aether\brain.py aether\memory.py aether\ui\main_window.py" for details.
    pause
    exit /b 1
)

:: Launch Aether with pythonw to hide terminal window
start "" "%PYW%" "%MAIN%"
exit /b 0

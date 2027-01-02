@echo off
rem Turns the bar back on and opens it.
if exist "%USERPROFILE%\.time-left-t3\off" del "%USERPROFILE%\.time-left-t3\off"
start "" /min powershell.exe -NoProfile -ExecutionPolicy Bypass -Sta -WindowStyle Hidden -File "%~dp0bar.ps1"

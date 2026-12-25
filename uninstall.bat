@echo off
setlocal
set "DST=%USERPROFILE%\.gemini\config\plugins\agy-coldstart-intro"

if exist "%DST%" (
  echo [AGY Cold-Start Intro] Removing "%DST%"...
  rmdir /s /q "%DST%"
  echo [AGY Cold-Start Intro] Uninstalled cleanly.
) else (
  echo [AGY Cold-Start Intro] Plugin directory not found: "%DST%"
)
pause

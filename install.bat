@echo off
setlocal
set "SRC=%~dp0"
set "DST=%USERPROFILE%\.gemini\config\plugins\agy-coldstart-intro"

echo [AGY Cold-Start Intro] Installing to "%DST%"...
if not exist "%DST%" mkdir "%DST%"

robocopy "%SRC%." "%DST%" /MIR /XD ".git" ".state" /XF "install.bat" "uninstall.bat" "install.sh" "uninstall.sh" ".gitignore" /NFL /NDL /NJH /NJS /NC /NS >nul
if %ERRORLEVEL% GTR 7 (
  echo [ERROR] Copy failed with code %ERRORLEVEL%.
  exit /b 1
)

echo [AGY Cold-Start Intro] Installed successfully (zero-ASAR, zero config.json modification).
echo [TIP] Make sure your Antigravity shortcut includes --remote-debugging-port=0.
echo [TIP] Open Antigravity -^> Customizations -^> Plugins to verify "AGY Cold-Start Intro (2K 60fps)" is enabled.
pause

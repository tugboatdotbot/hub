@echo off
rem Starts Meadow on this PC: the background program, then an Edge window shaped like the wall.
rem   tools\start-wall.cmd          a portrait window (for trying it on a monitor)
rem   tools\start-wall.cmd wall     full screen, for a real wall display
rem   add "lan"          so phones on the home Wi-Fi can connect: scan the code on the wall (see docs\wall.md)
setlocal
set MODE=window
set CORE=
for %%a in (%*) do (
  if /i "%%~a"=="wall" set MODE=wall
  if /i "%%~a"=="lan" set CORE=--lan
)
cd /d "%~dp0.."

where node >nul 2>nul || (echo Meadow needs Node.js 24 or newer: https://nodejs.org & pause & exit /b 1)

rem Fetch the painting's art and build the scene if this copy doesn't have them yet (quick when it does).
node tools\prepare.mjs || (echo Meadow couldn't get ready. The lines above say why. & pause & exit /b 1)

rem Start the background program unless it is already running.
powershell -NoProfile -Command "try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8480/api/registry -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }"
if errorlevel 1 (
  start "Meadow (close this window to stop Meadow)" /min node src\core\run.ts %CORE%
  powershell -NoProfile -Command "for ($i = 0; $i -lt 60; $i++) { try { Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8480/api/registry -TimeoutSec 1 | Out-Null; exit 0 } catch { Start-Sleep -Milliseconds 250 } }; exit 1"
  if errorlevel 1 (echo Meadow didn't start. Look at the minimized Meadow window for the reason. & pause & exit /b 1)
)

set PROFILE=%LOCALAPPDATA%\Meadow\edge-profile
if /i "%MODE%"=="wall" (
  start "" msedge --kiosk http://127.0.0.1:8480/ --edge-kiosk-type=fullscreen --user-data-dir="%PROFILE%" --autoplay-policy=no-user-gesture-required --no-first-run
) else (
  start "" msedge --app=http://127.0.0.1:8480/ --user-data-dir="%PROFILE%" --autoplay-policy=no-user-gesture-required --window-size=560,1000 --no-first-run
)
echo Meadow is running. Settings: http://127.0.0.1:8480/settings

@echo off
rem Cortex from the source files: double-click to open the desktop app (installs what is missing the first time).
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Premiere ouverture : installation de Cortex, quelques minutes...
  call npm install
  if errorlevel 1 ( echo. & echo Installation impossible : Node.js est-il installe ? https://nodejs.org & pause & exit /b 1 )
)
start "" "node_modules\electron\dist\electron.exe" .

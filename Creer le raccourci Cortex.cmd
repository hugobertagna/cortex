@echo off
rem Puts a "Cortex" shortcut on the Desktop and in the Start menu, pointing at these source files.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" call "%~dp0Cortex.cmd"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$s = New-Object -ComObject WScript.Shell; $root = (Get-Location).Path;" ^
  "foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {" ^
  "  $l = $s.CreateShortcut((Join-Path $dir 'Cortex.lnk'));" ^
  "  $l.TargetPath = Join-Path $root 'node_modules\electron\dist\electron.exe'; $l.Arguments = '.';" ^
  "  $l.WorkingDirectory = $root; $l.IconLocation = (Join-Path $root 'build\icon.ico') + ',0';" ^
  "  $l.Description = 'Cortex (depuis les sources)'; $l.Save() }"
echo Raccourci Cortex cree sur le Bureau et dans le menu Demarrer.
pause

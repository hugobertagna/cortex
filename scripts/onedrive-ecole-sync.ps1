# Copie le OneDrive de l'école (synchronisé sur ce PC par l'appli OneDrive de
# Windows) vers le serveur Cortex, dans un seul sens : PC -> serveur.
# Le serveur ne touche jamais au OneDrive de l'école. Lancé toutes les 15 min
# par la tâche planifiée « Cortex – OneDrive école » (voir scripts/vm/README.md).
param(
  [string]$Source = (Join-Path $env:USERPROFILE 'OneDrive - INSTITUTION CHARTREUX'),
  [string]$HostName = 'oracle-vm',
  [string]$Dest = '/srv/cortex-ecole/OneDrive'
)
$ErrorActionPreference = 'Stop'
$log = Join-Path $env:USERPROFILE '.cortex\ecole-sync.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
if (-not (Test-Path -LiteralPath $Source)) { "$(Get-Date -f s) dossier absent : $Source" | Out-File -Append -Encoding utf8 $log; exit 1 }

$rclone = (Get-Command rclone -ErrorAction SilentlyContinue).Source
if (-not $rclone) {
  $rclone = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Rclone.Rclone*\*\rclone.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $rclone) { "$(Get-Date -f s) rclone introuvable" | Out-File -Append -Encoding utf8 $log; exit 1 }

# Garde le journal court.
if ((Test-Path $log) -and (Get-Item $log).Length -gt 2MB) { Move-Item -Force $log "$log.1" }

& $rclone sync $Source ":sftp:$Dest" `
  --sftp-ssh "ssh -o BatchMode=yes -o ConnectTimeout=20 $HostName" `
  --exclude '~$*' --exclude '*.tmp' --exclude 'desktop.ini' --exclude '.849C9593-D756-4E56-8D6E-42412F2A707B' `
  --sftp-shell-type unix --sftp-md5sum-command none --sftp-sha1sum-command none `
  --transfers 4 --checkers 8 --stats-one-line --stats 0 `
  --log-level NOTICE --log-file $log
"$(Get-Date -f s) fin, code $LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
exit $LASTEXITCODE

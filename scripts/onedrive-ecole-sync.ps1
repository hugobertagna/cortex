# ANCIENNE MÉTHODE (par SSH et tâche planifiée), remplacée par l'appli Cortex : « Copies de ce PC… » (clic droit sur
# l'icône près de l'horloge) fait la copie du OneDrive sans SSH ni rclone, et retire cette tâche planifiée du PC qui l'active.
# Gardé pour un PC qui n'a pas encore l'appli à jour. Voir « Copies depuis les PC » de scripts/vm/README.md.
# Copie le OneDrive de l'école (synchronisé sur ce PC par l'appli OneDrive de
# Windows) vers le serveur Cortex, dans un seul sens : PC -> serveur.
# Le serveur ne touche jamais au OneDrive de l'école. Lancé toutes les 15 min
# par la tâche planifiée « Cortex – OneDrive école » (voir scripts/vm/README.md).
param(
  [string]$Source = (Join-Path $env:USERPROFILE 'OneDrive - INSTITUTION CHARTREUX'),
  [string]$HostName = 'oracle-vm',
  [string]$Dest = '/srv/cortex-ecole/OneDrive',
  [string]$StatusDir = '/srv/cortex-ecole/status'
)
$ErrorActionPreference = 'Stop'
$log = Join-Path $env:USERPROFILE '.cortex\ecole-sync.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null

# Le signal du carnet de santé de Cortex (lib/health.js) : à chaque passage, {at, pc, ok, detail} dans
# $StatusDir/ecole.json du serveur, pour qu'il distingue « PC éteint », « Outlook fermé » et « relais cassé ».
# Envoyé par ssh (pas par rclone, qui peut manquer) ; un échec n'est que noté dans le journal.
function Send-Status([bool]$ok, [string]$detail) {
  try {
    $j = @{ at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); pc = $env:COMPUTERNAME; ok = $ok; detail = $detail } | ConvertTo-Json -Compress
    $OutputEncoding = New-Object Text.UTF8Encoding $false
    $j | & ssh -o BatchMode=yes -o ConnectTimeout=20 $HostName "cat > $StatusDir/ecole.json.tmp && mv -f $StatusDir/ecole.json.tmp $StatusDir/ecole.json"
    if ($LASTEXITCODE) { "$(Get-Date -f s) signal de santé non envoyé : code $LASTEXITCODE" | Out-File -Append -Encoding utf8 $log }
  } catch { "$(Get-Date -f s) signal de santé non envoyé : $($_.Exception.Message)" | Out-File -Append -Encoding utf8 $log }
}
trap { Send-Status $false "erreur : $($_.Exception.Message)"; break }
if (-not (Test-Path -LiteralPath $Source)) { "$(Get-Date -f s) dossier absent : $Source" | Out-File -Append -Encoding utf8 $log; Send-Status $false "dossier absent sur le PC"; exit 1 }

$rclone = (Get-Command rclone -ErrorAction SilentlyContinue).Source
if (-not $rclone) {
  $rclone = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Rclone.Rclone*\*\rclone.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
}
if (-not $rclone) { "$(Get-Date -f s) rclone introuvable" | Out-File -Append -Encoding utf8 $log; Send-Status $false "rclone introuvable sur le PC"; exit 1 }

# Garde le journal court.
if ((Test-Path $log) -and (Get-Item $log).Length -gt 2MB) { Move-Item -Force $log "$log.1" }

& $rclone sync $Source ":sftp:$Dest" `
  --sftp-ssh "ssh -o BatchMode=yes -o ConnectTimeout=20 $HostName" `
  --exclude '~$*' --exclude '*.tmp' --exclude 'desktop.ini' --exclude '.849C9593-D756-4E56-8D6E-42412F2A707B' `
  --sftp-shell-type unix --sftp-md5sum-command none --sftp-sha1sum-command none `
  --transfers 4 --checkers 8 --stats-one-line --stats 0 `
  --log-level NOTICE --log-file $log
$code = $LASTEXITCODE
"$(Get-Date -f s) fin, code $code" | Out-File -Append -Encoding utf8 $log
if ($code) { Send-Status $false "copie interrompue (rclone, code $code)" } else { Send-Status $true "" }
exit $code

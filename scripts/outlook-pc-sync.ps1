# ANCIENNE MÉTHODE (par SSH et tâche planifiée), remplacée par l'appli Cortex : « Copies de ce PC… » (clic droit sur
# l'icône près de l'horloge) fait les mails d'Outlook sans SSH ni rclone, et retire cette tâche planifiée du PC qui l'active.
# Gardé pour un PC qui n'a pas encore l'appli à jour. Voir « Copies depuis les PC » de scripts/vm/README.md.
# Copie vers le serveur Cortex les mails des boîtes de l'Outlook classique de ce PC (celles d'une école qui
# n'accepte aucune autre application), et envoie par Outlook ce que Cortex a écrit (réponses, brouillons).
# Lancé toutes les 2 minutes par la tâche planifiée « Cortex - Outlook du PC » (voir scripts/vm/README.md).
#   PC -> serveur : %USERPROFILE%\.cortex\outlook-pc\out\<adresse>\<heure>.jsonl  ->  /srv/cortex-ecole/mail/<adresse>/
#   serveur -> PC : /srv/cortex-ecole/outbox/*.json  ->  envoyé (ou gardé en brouillon) par Outlook
param(
  [string]$HostName = 'oracle-vm',
  [string]$RemoteMail = '/srv/cortex-ecole/mail',
  [string]$RemoteOutbox = '/srv/cortex-ecole/outbox',
  [string]$StatusDir = '/srv/cortex-ecole/status',
  [string[]]$Only = @()  # adresses à copier (vide : toutes celles d'Outlook)
)
$ErrorActionPreference = 'Stop'
$base = Join-Path $env:USERPROFILE '.cortex\outlook-pc'
$stage = Join-Path $base 'out'
$inbox = Join-Path $base 'outbox'
$log = Join-Path $base 'sync.log'
New-Item -ItemType Directory -Force $stage, $inbox | Out-Null
if ((Test-Path $log) -and (Get-Item $log).Length -gt 2MB) { Move-Item -Force $log "$log.1" }
function Write-Log($m) { "$(Get-Date -f s) $m" | Out-File -Append -Encoding utf8 $log }
$utf8 = New-Object Text.UTF8Encoding $false

# Le signal du carnet de santé de Cortex (lib/health.js) : à chaque passage, {at, pc, ok, detail} dans
# $StatusDir/outlook.json du serveur, pour qu'il distingue « PC éteint », « Outlook fermé » et « relais cassé ».
# Envoyé par ssh (pas par rclone, qui peut manquer) ; un échec n'est que noté dans le journal.
function Send-Status([bool]$ok, [string]$detail) {
  try {
    $j = @{ at = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); pc = $env:COMPUTERNAME; ok = $ok; detail = $detail } | ConvertTo-Json -Compress
    $OutputEncoding = New-Object Text.UTF8Encoding $false
    $j | & ssh -o BatchMode=yes -o ConnectTimeout=20 $HostName "cat > $StatusDir/outlook.json.tmp && mv -f $StatusDir/outlook.json.tmp $StatusDir/outlook.json"
    if ($LASTEXITCODE) { Write-Log "signal de santé non envoyé : code $LASTEXITCODE" }
  } catch { Write-Log "signal de santé non envoyé : $($_.Exception.Message)" }
}
trap { Send-Status $false "erreur : $($_.Exception.Message)"; break }
$problem = $null

$rclone = (Get-Command rclone -ErrorAction SilentlyContinue).Source
if (-not $rclone) { $rclone = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Rclone.Rclone*\*\rclone.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName }
if (-not $rclone) { Write-Log 'rclone introuvable'; Send-Status $false 'rclone introuvable sur le PC'; exit 1 }
$sftp = @('--sftp-ssh', "ssh -o BatchMode=yes -o ConnectTimeout=20 $HostName", '--sftp-shell-type', 'unix',
  '--sftp-md5sum-command', 'none', '--sftp-sha1sum-command', 'none', '--log-level', 'ERROR', '--log-file', $log)

# Outlook seulement s'il tourne déjà : le script ne l'ouvre pas tout seul (pas de fenêtre surprise)
try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { Write-Log 'Outlook fermé : rien à faire'; Send-Status $true 'Outlook fermé'; exit 0 }
$ns = $ol.GetNamespace('MAPI')

$stateFile = Join-Path $base 'state.json'
$state = @{}
if (Test-Path $stateFile) { (Get-Content -Raw -Encoding utf8 $stateFile | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $state[$_.Name] = $_.Value } }

$PR_SMTP = 'http://schemas.microsoft.com/mapi/proptag/0x39FE001E'
$PR_MSGID = 'http://schemas.microsoft.com/mapi/proptag/0x1035001F'
$sha = [Security.Cryptography.SHA1]::Create()
function Get-Key($s) { -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)) | ForEach-Object { $_.ToString('x2') }) }
function Get-Smtp($entry, $fallback) {
  try { $u = $entry.GetExchangeUser(); if ($u -and $u.PrimarySmtpAddress) { return $u.PrimarySmtpAddress } } catch {}
  try { $v = $entry.PropertyAccessor.GetProperty($PR_SMTP); if ($v) { return $v } } catch {}
  return $fallback
}
function Get-Recipients($item, $type) {
  $list = @()
  foreach ($r in $item.Recipients) { if ($r.Type -eq $type) { $list += @{ name = $r.Name; address = (Get-Smtp $r.AddressEntry $r.Address) } } }
  return , $list
}

# ---------- 1. les nouveaux mails, boîte par boîte ----------
foreach ($acct in $ns.Accounts) {
  $address = "$($acct.SmtpAddress)".ToLower()
  if (-not $address -or ($Only.Count -and $Only -notcontains $address)) { continue }
  try { $store = $acct.DeliveryStore } catch { continue }
  $st = $state[$address]
  $keys = New-Object 'System.Collections.Generic.HashSet[string]'
  if ($st -and $st.keys) { foreach ($k in $st.keys) { [void]$keys.Add($k) } }
  $since = if ($st -and $st.since) { [datetime]$st.since } else { (Get-Date).AddYears(-1) }
  $newest = $since
  $records = New-Object System.Collections.Generic.List[string]
  foreach ($f in @(@{ id = 6; label = 'Boîte de réception' }, @{ id = 5; label = 'Envoyés' })) {
    try { $folder = $store.GetDefaultFolder($f.id) } catch { continue }
    $from = $since.AddDays(-1).ToUniversalTime().ToString('yyyy-MM-dd HH:mm')
    $items = $folder.Items.Restrict("@SQL=""urn:schemas:httpmail:datereceived"" >= '$from'")
    foreach ($m in $items) {
      if ($m.Class -ne 43) { continue }  # 43 : un mail (pas une invitation, un accusé...)
      $key = Get-Key $m.EntryID
      if ($keys.Contains($key)) { continue }
      $date = if ($f.id -eq 5) { $m.SentOn } else { $m.ReceivedTime }
      $msgId = $null; try { $msgId = $m.PropertyAccessor.GetProperty($PR_MSGID) } catch {}
      $fromAddr = if ($f.id -eq 5) { $address } else { Get-Smtp $m.Sender $m.SenderEmailAddress }
      $body = "$($m.Body)"; if ($body.Length -gt 20000) { $body = $body.Substring(0, 20000) }
      $rec = [ordered]@{
        key = $key; date = $date.ToUniversalTime().ToString('o'); subject = $m.Subject
        from = @{ name = $m.SenderName; address = $fromAddr }
        to = (Get-Recipients $m 1); cc = (Get-Recipients $m 2); labels = @($f.label); messageId = $msgId; text = $body
      }
      $records.Add(($rec | ConvertTo-Json -Compress -Depth 5))
      [void]$keys.Add($key)
      if ($date -gt $newest) { $newest = $date }
    }
  }
  if ($records.Count) {
    $dir = Join-Path $stage $address
    New-Item -ItemType Directory -Force $dir | Out-Null
    [IO.File]::WriteAllText((Join-Path $dir ((Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssfff') + '.jsonl')), ($records -join "`n") + "`n", $utf8)
    Write-Log "$address : $($records.Count) mail(s)"
  }
  # les 5000 dernières clés suffisent : la fenêtre relue ne remonte qu'à la veille du mail le plus récent
  $state[$address] = @{ since = $newest.ToString('o'); keys = @($keys) | Select-Object -Last 5000 }
}
[IO.File]::WriteAllText($stateFile, ($state | ConvertTo-Json -Depth 5 -Compress), $utf8)

# ---------- 2. vers le serveur (les fichiers partis sont effacés ici) ----------
if (Get-ChildItem $stage -Recurse -File -ErrorAction SilentlyContinue) {
  & $rclone move $stage ":sftp:$RemoteMail" @sftp --delete-empty-src-dirs
  if ($LASTEXITCODE) { Write-Log "copie vers le serveur : code $LASTEXITCODE"; $problem = "copie des mails vers le serveur interrompue (code $LASTEXITCODE)" }
}

# ---------- 3. ce que Cortex a écrit : envoyé par Outlook ----------
& $rclone move ":sftp:$RemoteOutbox" $inbox @sftp --include '[0-9]*.json'
foreach ($file in Get-ChildItem $inbox -Filter '*.json' | Sort-Object Name) {
  try {
    $job = Get-Content -Raw -Encoding utf8 $file.FullName | ConvertFrom-Json
    $account = $null
    foreach ($a in $ns.Accounts) { if ("$($a.SmtpAddress)".ToLower() -eq "$($job.from)".ToLower()) { $account = $a } }
    if (-not $account) { throw "compte $($job.from) absent d'Outlook" }
    $mail = $null
    if ($job.replyTo) {
      $id = "$($job.replyTo)".Replace("'", "''")
      $orig = $account.DeliveryStore.GetDefaultFolder(6).Items.Restrict("@SQL=""$PR_MSGID"" = '$id'") | Select-Object -First 1
      if ($orig) { $mail = $orig.Reply(); $mail.Body = "$($job.body)`r`n`r`n" + $mail.Body }
    }
    if (-not $mail) { $mail = $ol.CreateItem(0); $mail.Subject = $job.subject; $mail.Body = $job.body; $mail.To = ($job.to -join ';') }
    if ($job.cc) { $mail.CC = ($job.cc -join ';') }
    $mail.SendUsingAccount = $account
    if ($job.send) { $mail.Send(); Write-Log "envoyé par $($job.from) : $($job.subject)" } else { $mail.Save(); Write-Log "brouillon dans $($job.from) : $($job.subject)" }
    Remove-Item $file.FullName
  } catch {
    Write-Log "envoi impossible ($($file.Name)) : $($_.Exception.Message)"
    $problem = "un mail écrit par Cortex n'a pas pu partir (mis de côté dans echecs)"
    New-Item -ItemType Directory -Force (Join-Path $base 'echecs') | Out-Null
    Move-Item -Force $file.FullName (Join-Path $base 'echecs')
  }
}
if ($problem) { Send-Status $false $problem } else { Send-Status $true '' }

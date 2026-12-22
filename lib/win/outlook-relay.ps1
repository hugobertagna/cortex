# Cortex - the mails of the classic Outlook of this PC, for the relay of the Cortex application (lib/relay-client.js).
# Started by the application, never by hand. It talks to Outlook only: the application carries the files to the server.
# ASCII only: Windows PowerShell 5.1 reads a script without BOM in the code page of the PC.
#   -Mode Probe : prints {"open":true,"addresses":[...]} ; exit code 3 when the classic Outlook does not answer, with
#                 {"open":false,"classic":...,"newOutlook":...}: which Outlook programs run in this session
#   -Mode Read  : the new mails of each mailbox -> <Base>\out\<address>\<time>.jsonl (state in <Base>\state.json) ;
#                 prints {"unread":[...]}: the mailboxes Outlook did not open, told to the server, never silent
#   -Mode Send  : each <Base>\outbox\<name>.json is sent (or kept as a draft) by Outlook ; <name>.result.json = {ok, detail}
# Outlook is never started by this script (no surprise window): closed means exit code 3.
param(
  [ValidateSet('Probe', 'Read', 'Send')][string]$Mode = 'Probe',
  [Parameter(Mandatory = $true)][string]$Base,
  [string]$Only = ''   # addresses to copy, separated by commas (empty: every mailbox of Outlook)
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8
$wanted = @($Only -split ',' | ForEach-Object { $_.Trim().ToLower() } | Where-Object { $_ })

try { $ol = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application') } catch { $ol = $null }
if (-not $ol) {
  if ($Mode -eq 'Probe') {
    # OUTLOOK.EXE: the classic one (starting, or run as administrator); olk.exe: the new Outlook, which no program can read
    $session = [Diagnostics.Process]::GetCurrentProcess().SessionId
    $running = @(Get-Process -Name 'OUTLOOK', 'olk' -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session } | ForEach-Object { $_.ProcessName })
    [Console]::Out.WriteLine((@{ open = $false; classic = ($running -contains 'OUTLOOK'); newOutlook = ($running -contains 'olk') } | ConvertTo-Json -Compress))
  }
  exit 3
}
$ns = $ol.GetNamespace('MAPI')

function Get-Mailboxes {
  $list = @()
  foreach ($a in $ns.Accounts) {
    $address = "$($a.SmtpAddress)".ToLower()
    if (-not $address -or ($wanted.Count -and $wanted -notcontains $address)) { continue }
    $list += @{ address = $address; account = $a }
  }
  return $list   # every caller wraps it in @(...): with the comma, 5.1 would loop once over the whole list
}

if ($Mode -eq 'Probe') {
  $addresses = @(@(Get-Mailboxes) | ForEach-Object { $_.address })
  [Console]::Out.WriteLine((@{ open = $true; addresses = $addresses } | ConvertTo-Json -Compress))
  exit 0
}

$PR_SMTP = 'http://schemas.microsoft.com/mapi/proptag/0x39FE001E'
$PR_MSGID = 'http://schemas.microsoft.com/mapi/proptag/0x1035001F'

if ($Mode -eq 'Read') {
  $stage = Join-Path $Base 'out'
  New-Item -ItemType Directory -Force $stage | Out-Null
  $stateFile = Join-Path $Base 'state.json'
  $state = @{}
  if (Test-Path $stateFile) { (Get-Content -Raw -Encoding utf8 $stateFile | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $state[$_.Name] = $_.Value } }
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
  # the two labels Cortex shows, written without accents in this file
  $inboxLabel = 'Bo' + [char]0xEE + 'te de r' + [char]0xE9 + 'ception'
  $sentLabel = 'Envoy' + [char]0xE9 + 's'
  $unread = @()
  foreach ($box in @(Get-Mailboxes)) {
    $address = $box.address
    try { $store = $box.account.DeliveryStore; [void]$store.GetDefaultFolder(6) } catch { $unread += $address; continue }
    $st = $state[$address]
    $keys = New-Object 'System.Collections.Generic.HashSet[string]'
    if ($st -and $st.keys) { foreach ($k in $st.keys) { [void]$keys.Add($k) } }
    $since = if ($st -and $st.since) { [datetime]$st.since } else { (Get-Date).AddYears(-1) }
    $newest = $since
    $records = New-Object System.Collections.Generic.List[string]
    foreach ($f in @(@{ id = 6; label = $inboxLabel }, @{ id = 5; label = $sentLabel })) {
      try { $folder = $store.GetDefaultFolder($f.id) } catch { continue }
      $from = $since.AddDays(-1).ToUniversalTime().ToString('yyyy-MM-dd HH:mm')
      $items = $folder.Items.Restrict("@SQL=""urn:schemas:httpmail:datereceived"" >= '$from'")
      foreach ($m in $items) {
        if ($m.Class -ne 43) { continue }  # 43: a mail (not an invitation, a receipt...)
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
    }
    # the last 5000 keys are enough: the window read again only goes back to the day before the newest mail
    $state[$address] = @{ since = $newest.ToString('o'); keys = @($keys) | Select-Object -Last 5000 }
  }
  [IO.File]::WriteAllText($stateFile, ($state | ConvertTo-Json -Depth 5 -Compress), $utf8)
  [Console]::Out.WriteLine((@{ unread = @($unread) } | ConvertTo-Json -Compress))
  exit 0
}

# ---------- Send: what Cortex wrote, sent by Outlook ----------
$outbox = Join-Path $Base 'outbox'
foreach ($file in Get-ChildItem $outbox -Filter '*.json' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '*.result.json' } | Sort-Object Name) {
  $result = @{ ok = $true; detail = '' }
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
    if ($job.send) { $mail.Send() } else { $mail.Save() }
  } catch {
    $result = @{ ok = $false; detail = "$($_.Exception.Message)" }
  }
  # written right after Outlook took the mail: the application notes it sent before anything else
  [IO.File]::WriteAllText(($file.FullName -replace '\.json$', '.result.json'), ($result | ConvertTo-Json -Compress), $utf8)
}
exit 0

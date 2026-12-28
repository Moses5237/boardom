<#
Keeps a second copy of Boardom's backups on this Windows computer, encrypted for the Windows account that
runs it: on another computer, or as another person, the copies can't be opened.

  powershell -File pull-backup.ps1 -Server ubuntu@<server>            fetches the newest backup
  powershell -File pull-backup.ps1 -Open <file.db.enc> -To <file.db>  opens a copy again

Each run deletes copies that are 30 days old, but never the newest one that opens.
#>
param(
  [string]$Server,
  [string]$Folder = (Join-Path $env:USERPROFILE 'BoardomBackups'),
  [string]$Open,
  [string]$To
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$purpose = [Text.Encoding]::UTF8.GetBytes('boardom-backup')
$account = [Security.Cryptography.DataProtectionScope]::CurrentUser

function Get-Sha256([byte[]]$Bytes) {
  $sha = [Security.Cryptography.SHA256]::Create()
  try { -join ($sha.ComputeHash($Bytes) | ForEach-Object { $_.ToString('x2') }) } finally { $sha.Dispose() }
}
function Open-Copy([string]$Path) {
  # The comma keeps it an array of bytes.
  , [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($Path), $purpose, $account)
}
# The hash of what is in a copy, or nothing when it is missing or damaged: Windows checks that it is whole.
# One that can't be read just now is neither, and stops the script.
function Get-CopyHash([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  try { Get-Sha256 (Open-Copy $Path) } catch [Security.Cryptography.CryptographicException] { $null }
}
function Invoke-Server([string]$Command) {
  $answer = & ssh -o BatchMode=yes -o ConnectTimeout=20 $Server $Command
  if ($LASTEXITCODE -ne 0) { throw "The server did not answer: ssh ended with $LASTEXITCODE" }
  $answer
}

if ($Open) {
  if (-not $To) { throw 'Say where to put it: -To <file.db>' }
  if (Test-Path -LiteralPath $To) { throw "$To exists already" }
  $target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($To)
  [IO.File]::WriteAllBytes($target, (Open-Copy (Resolve-Path -LiteralPath $Open).ProviderPath))
  Write-Output "Opened: $target"
  exit 0
}
if (-not $Server) { throw 'Say which server: -Server ubuntu@<server>' }

New-Item -ItemType Directory -Force -Path $Folder | Out-Null
try {
  # The newest backup, and "<sha256>  <its name>" as noted when it was made. No double quotes in the command: Windows PowerShell drops them.
  $name, $note = Invoke-Server 'cd ~/boardom-backups && n=$(ls -1 | grep -E ^boardom-.*[.]db$ | sort | tail -1) && echo $n && if [ -f $n.sha256 ]; then cat $n.sha256; fi'
  if ("$name" -notmatch '^boardom-\d{4}-\d\d-\d\dT[0-9A-Z-]+\.db$') { throw "No backup on the server: $name" }
  if ("$note" -notmatch "^([0-9a-f]{64})\s+$([regex]::Escape($name))`$") { throw "No hash is noted for $name. Run backup.sh on the server again." }
  $hash = $Matches[1]
  $copy = Join-Path $Folder "$name.enc"

  $kept = Get-CopyHash $copy
  # A backup never changes once it is made, so one of the two notes is wrong.
  if ($kept -and $kept -ne $hash) { throw "$name on the server is not what it was. The good copy here stays: $copy" }
  if (-not $kept) {
    # As text, so it never lies on this disk unencrypted.
    $text = (Invoke-Server "base64 -w 0 ~/boardom-backups/$name") -join ''
    $bytes = [Convert]::FromBase64String($text)
    if ((Get-Sha256 $bytes) -ne $hash) { throw "$name is damaged on the server, or did not arrive whole" }
    [IO.File]::WriteAllBytes("$copy.part", [Security.Cryptography.ProtectedData]::Protect($bytes, $purpose, $account))
    if ((Get-CopyHash "$copy.part") -ne $hash) { throw "The copy of $name can't be opened again" }
    Move-Item -Force -LiteralPath "$copy.part" -Destination $copy
  }
  Invoke-Server 'touch ~/boardom-backups/last-pull' | Out-Null
  Write-Output "Kept: $copy"
} finally {
  # Also when nothing new came.
  Remove-Item -Path (Join-Path $Folder 'boardom-*.db.enc.part')
  $oldest = (Get-Date).ToUniversalTime().AddDays(-30).ToString('yyyy-MM-dd')
  $copies = @(Get-ChildItem -LiteralPath $Folder |
    Where-Object { $_.Name -match '^boardom-\d{4}-\d\d-\d\dT[0-9A-Z-]+\.db\.enc$' } | Sort-Object Name -Descending)
  $good = $copies | Where-Object { Get-CopyHash $_.FullName } | Select-Object -First 1
  if ($good) {
    $copies | Where-Object { $_.Name -lt $good.Name -and $_.Name.Substring(8, 10) -le $oldest } | Remove-Item
  }
}

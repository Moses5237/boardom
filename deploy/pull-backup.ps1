<#
Keeps a second copy of Boardom's backups on this Windows computer, encrypted for the Windows account that
runs it: on another computer, or as another person, the copies can't be opened.

  powershell -File pull-backup.ps1 -Server ubuntu@<server>            fetches the newest backup
  powershell -File pull-backup.ps1 -Open <file.db.enc> -To <file.db>  opens a copy again

Each run deletes copies that are 30 days old, but never the newest one.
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
function Test-Copy([string]$Path, [string]$Hash) {
  if (-not (Test-Path -LiteralPath $Path)) { return $false }
  try { (Get-Sha256 (Open-Copy $Path)) -eq $Hash } catch { $false }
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
  # "<sha256>  boardom-<time>.db". No double quotes in the command: Windows PowerShell drops them.
  $line = Invoke-Server 'cd ~/boardom-backups && ls -1 | grep -E ^boardom-.*[.]db$ | sort | tail -1 | xargs -r sha256sum'
  if ("$line" -notmatch '^([0-9a-f]{64})\s+(boardom-\d{4}-\d\d-\d\dT[0-9A-Z-]+\.db)$') { throw "No backup on the server: $line" }
  $hash, $name = $Matches[1], $Matches[2]
  $copy = Join-Path $Folder "$name.enc"

  if (-not (Test-Copy $copy $hash)) {
    # As text, so it never lies on this disk unencrypted.
    $text = (Invoke-Server "base64 -w 0 ~/boardom-backups/$name") -join ''
    $bytes = [Convert]::FromBase64String($text)
    if ((Get-Sha256 $bytes) -ne $hash) { throw "$name did not arrive whole" }
    [IO.File]::WriteAllBytes("$copy.part", [Security.Cryptography.ProtectedData]::Protect($bytes, $purpose, $account))
    if (-not (Test-Copy "$copy.part" $hash)) { throw "The copy of $name can't be opened again" }
    Move-Item -Force -LiteralPath "$copy.part" -Destination $copy
  }
  Invoke-Server 'touch ~/boardom-backups/last-pull' | Out-Null
  Write-Output "Kept: $copy"
} finally {
  # Also when nothing new came.
  Remove-Item -Path (Join-Path $Folder 'boardom-*.db.enc.part')
  $oldest = (Get-Date).ToUniversalTime().AddDays(-30).ToString('yyyy-MM-dd')
  Get-ChildItem -LiteralPath $Folder -Filter 'boardom-*.db.enc' | Sort-Object Name -Descending | Select-Object -Skip 1 |
    Where-Object { $_.Name.Substring(8, 10) -le $oldest } | Remove-Item
}

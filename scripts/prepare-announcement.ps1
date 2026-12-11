$ErrorActionPreference = 'Stop'
$keyPath = Join-Path $env:LOCALAPPDATA 'UnixGramHistory\updater-signing\news.dpapi'
$secret = Get-Content -LiteralPath $keyPath -Raw | ConvertTo-SecureString
[Net.NetworkCredential]::new('', $secret).Password | node (Join-Path $PSScriptRoot 'prepare-announcement.mjs') @args
if ($LASTEXITCODE -ne 0) { throw 'Announcement preparation failed.' }

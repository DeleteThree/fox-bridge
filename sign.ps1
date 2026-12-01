# Signs the extension with Mozilla (unlisted channel) and saves the .xpi in signed\.
# Needs API credentials from https://addons.mozilla.org/developers/addon/api/key/
# Set them in your own terminal first (they are not stored anywhere):
#   $env:AMO_JWT_ISSUER = '<JWT issuer>'
#   $env:AMO_JWT_SECRET = '<JWT secret>'
#   .\sign.ps1
$ErrorActionPreference = 'Stop'
if (-not $env:AMO_JWT_ISSUER -or -not $env:AMO_JWT_SECRET) {
  Write-Error 'Set $env:AMO_JWT_ISSUER and $env:AMO_JWT_SECRET first (see the comments at the top of this file).'
}
$root = $PSScriptRoot
$ext = Join-Path $root 'extension'
$art = Join-Path $root 'web-ext-artifacts'
Push-Location $ext
try {
  npx --yes web-ext sign --channel=unlisted --source-dir . --artifacts-dir $art `
    --api-key $env:AMO_JWT_ISSUER --api-secret $env:AMO_JWT_SECRET
  if ($LASTEXITCODE -ne 0) { throw "web-ext sign failed (exit $LASTEXITCODE)" }
} finally { Pop-Location }
$xpi = Get-ChildItem $art -Filter *.xpi | Sort-Object LastWriteTime -Descending | Select-Object -First 1
$ver = (Get-Content (Join-Path $ext 'manifest.json') -Raw | ConvertFrom-Json).version
$dest = Join-Path $root "signed\fox-bridge-$ver.xpi"
Copy-Item $xpi.FullName $dest -Force
Write-Host "Signed copy saved: $dest"
Write-Host 'Install it: drag the file onto a Firefox window, or File > Open File, then click Add.'

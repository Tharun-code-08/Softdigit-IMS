<#
.SYNOPSIS
  Package the Tauri desktop app as an MSIX for the Microsoft Store.

.DESCRIPTION
  Tauri does not produce MSIX itself. This script builds the release exe (unless
  -SkipBuild), stages it with the Store logos and a manifest rendered from
  AppxManifest.template.xml + store-identity.json, and packs it with makeappx
  from the Windows SDK.

  For the Store, upload the UNSIGNED .msix: Microsoft signs it when it is
  published, so no code-signing certificate is needed. -Store refuses the TEST
  identity, so a package for Partner Center always carries the real one.

  For a local test install, pass -CertificatePath (a .pfx whose subject equals
  the manifest Publisher). See README.md, "Microsoft Store (MSIX)".

.EXAMPLE
  npm run msix --workspace=desktop                  # local test package
  npm run msix --workspace=desktop -- -Store        # package for Partner Center
#>
[CmdletBinding()]
param(
  [switch]$Store,
  [switch]$SkipBuild,
  [string]$CertificatePath,
  [SecureString]$CertificatePassword
)

$ErrorActionPreference = 'Stop'
$desktopDir = Split-Path -Parent $PSScriptRoot
$tauriDir = Join-Path $desktopDir 'src-tauri'
$releaseDir = Join-Path $tauriDir 'target\release'
$outDir = Join-Path $tauriDir 'target\msix'
$stageDir = Join-Path $outDir 'stage'

function Find-SdkTool([string]$name) {
  $kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
  $tool = Get-ChildItem $kits -Recurse -Filter $name -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } |
    Sort-Object { [version]($_.Directory.Parent.Name -replace '[^\d.]', '') } -Descending |
    Select-Object -First 1
  if (-not $tool) { throw "$name not found. Install the Windows 10/11 SDK (Visual Studio Installer > Individual components)." }
  $tool.FullName
}

function ConvertTo-XmlText([string]$value) { [System.Security.SecurityElement]::Escape($value) }

# --- Identity and version ----------------------------------------------------
$identity = Get-Content (Join-Path $PSScriptRoot 'store-identity.json') -Raw | ConvertFrom-Json
$tauriConf = Get-Content (Join-Path $tauriDir 'tauri.conf.json') -Raw | ConvertFrom-Json
if ($tauriConf.version -notmatch '^\d+\.\d+\.\d+$') { throw "tauri.conf.json version '$($tauriConf.version)' must be MAJOR.MINOR.PATCH" }
# The Store requires the fourth (revision) part to be 0.
$version = "$($tauriConf.version).0"

if ($Store -and ($identity.identityName -like '*.Test' -or $identity.publisher -like '*Test*')) {
  throw 'store-identity.json still holds the TEST identity. Copy Package/Identity/Name, Publisher and PublisherDisplayName from Partner Center first.'
}

# --- Build -------------------------------------------------------------------
if (-not $SkipBuild) {
  $cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
  if ((Test-Path $cargoBin) -and ($env:Path -notlike "*$cargoBin*")) { $env:Path = "$cargoBin;$env:Path" }
  Push-Location $desktopDir
  try {
    # The release exe embeds the web bundle; the NSIS/MSI bundles are not needed here.
    npx tauri build --no-bundle
    if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
  } finally { Pop-Location }
}
$exe = Join-Path $releaseDir 'retail-ims-desktop.exe'
if (-not (Test-Path $exe)) { throw "Release exe not found at $exe (build first, or drop -SkipBuild)." }

# --- Stage -------------------------------------------------------------------
if (Test-Path $stageDir) { Remove-Item $stageDir -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $stageDir 'Assets') | Out-Null
Copy-Item $exe $stageDir
foreach ($logo in 'StoreLogo.png', 'Square44x44Logo.png', 'Square71x71Logo.png', 'Square150x150Logo.png') {
  Copy-Item (Join-Path $tauriDir "icons\$logo") (Join-Path $stageDir 'Assets')
}

$manifest = Get-Content (Join-Path $PSScriptRoot 'AppxManifest.template.xml') -Raw
$values = @{
  IdentityName         = $identity.identityName
  Publisher            = $identity.publisher
  PublisherDisplayName = $identity.publisherDisplayName
  DisplayName          = $identity.displayName
  Description          = $identity.description
  Version              = $version
}
foreach ($key in $values.Keys) { $manifest = $manifest.Replace("{{$key}}", (ConvertTo-XmlText $values[$key])) }
if ($manifest -match '\{\{\w+\}\}') { throw "Unfilled manifest value: $($Matches[0])" }
[System.IO.File]::WriteAllText((Join-Path $stageDir 'AppxManifest.xml'), $manifest, (New-Object System.Text.UTF8Encoding $false))

# --- Pack (and optionally sign) ------------------------------------------------
$suffix = if ($Store) { 'store' } else { 'test' }
$msix = Join-Path $outDir "SoftdigitIMS_${version}_x64_$suffix.msix"
& (Find-SdkTool 'makeappx.exe') pack /o /h SHA256 /d $stageDir /p $msix
if ($LASTEXITCODE -ne 0) { throw "makeappx failed ($LASTEXITCODE)" }

if ($CertificatePath) {
  $signArgs = @('sign', '/fd', 'SHA256', '/f', $CertificatePath)
  if ($CertificatePassword) {
    $plain = [System.Net.NetworkCredential]::new('', $CertificatePassword).Password
    $signArgs += @('/p', $plain)
  }
  & (Find-SdkTool 'signtool.exe') @signArgs $msix
  if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE)" }
}

Write-Host ''
Write-Host "MSIX: $msix"
Write-Host "Identity: $($identity.identityName)  Publisher: $($identity.publisher)  Version: $version"
if ($Store) { Write-Host 'Upload this unsigned package in Partner Center > Packages. Microsoft signs it on publish.' }

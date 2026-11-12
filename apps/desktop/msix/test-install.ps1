<#
.SYNOPSIS
  Install the TEST MSIX on this PC and run the Windows App Certification Kit.
  Run from an elevated (Administrator) PowerShell.

.DESCRIPTION
  Windows only installs signed MSIX packages. The Store signs the real package,
  so this is only for trying the package locally before submitting:
    1. creates a self-signed certificate whose subject matches the TEST
       identity's Publisher (CN=Softdigit Consulting Test),
    2. trusts it on this PC (Local Machine > Trusted People),
    3. signs the test .msix built by build-msix.ps1,
    4. installs it, and
    5. runs WACK (the checks the Store also runs) and saves the report.
  Undo everything with test-uninstall.ps1.
#>
$ErrorActionPreference = 'Stop'
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Run this from an elevated PowerShell (Run as administrator).'
}

$tauriDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'src-tauri'
$outDir = Join-Path $tauriDir 'target\msix'
$msix = Get-ChildItem $outDir -Filter 'SoftdigitIMS_*_test.msix' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $msix) { throw "No test package in $outDir. Run: npm run msix --workspace=desktop" }
$identity = Get-Content (Join-Path $PSScriptRoot 'store-identity.json') -Raw | ConvertFrom-Json
if ($identity.identityName -notlike '*.Test') { throw 'store-identity.json holds the Store identity; this script is for the TEST package only.' }

$kits = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
$signtool = Get-ChildItem (Join-Path $kits 'bin') -Recurse -Filter signtool.exe | Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
$appcert = Join-Path $kits 'App Certification Kit\appcert.exe'

Write-Host "1/5 Test certificate for $($identity.publisher)"
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq $identity.publisher } | Select-Object -First 1
if (-not $cert) {
  $cert = New-SelfSignedCertificate -Type Custom -Subject $identity.publisher -KeyUsage DigitalSignature `
    -FriendlyName 'Softdigit IMS MSIX test signing' -CertStoreLocation Cert:\CurrentUser\My `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}') -NotAfter (Get-Date).AddYears(1)
}

Write-Host '2/5 Trusting it on this PC (Local Machine > Trusted People)'
$cer = Join-Path $outDir 'msix-test-signing.cer'
Export-Certificate -Cert $cert -FilePath $cer | Out-Null
Import-Certificate -FilePath $cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null

Write-Host "3/5 Signing $($msix.Name)"
& $signtool.FullName sign /fd SHA256 /sha1 $cert.Thumbprint /s My $msix.FullName
if ($LASTEXITCODE -ne 0) { throw "signtool failed ($LASTEXITCODE)" }

Write-Host '4/5 Installing'
Get-AppxPackage -Name $identity.identityName | Remove-AppxPackage -ErrorAction SilentlyContinue
Add-AppxPackage -Path $msix.FullName
$pkg = Get-AppxPackage -Name $identity.identityName
Write-Host "    Installed $($pkg.PackageFullName)"

Write-Host '5/5 Windows App Certification Kit (takes a few minutes)'
$report = Join-Path $outDir 'wack-report.xml'
if (Test-Path $report) { Remove-Item $report }
& $appcert reset | Out-Null
& $appcert test -appxpackagepath $msix.FullName -reportoutputpath $report
if (Test-Path $report) {
  [xml]$xml = Get-Content $report
  Write-Host "    Overall result: $($xml.REPORT.OVERALL_RESULT)   (report: $report)"
} else {
  Write-Host '    WACK produced no report.'
}
Write-Host ''
Write-Host 'Done. Start "Softdigit IMS" from the Start menu to try the packaged app.'

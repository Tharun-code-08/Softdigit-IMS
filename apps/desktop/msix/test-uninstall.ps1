<#
.SYNOPSIS
  Undo test-install.ps1: remove the TEST package and its test certificate.
  Run from an elevated (Administrator) PowerShell.
#>
$ErrorActionPreference = 'Stop'
$identity = Get-Content (Join-Path $PSScriptRoot 'store-identity.json') -Raw | ConvertFrom-Json
if ($identity.identityName -notlike '*.Test') { throw 'store-identity.json holds the Store identity; this script is for the TEST package only.' }

Get-AppxPackage -Name $identity.identityName | Remove-AppxPackage
foreach ($store in 'Cert:\LocalMachine\TrustedPeople', 'Cert:\CurrentUser\My') {
  Get-ChildItem $store | Where-Object { $_.Subject -eq $identity.publisher } | Remove-Item
}
Write-Host "Removed $($identity.identityName) and the '$($identity.publisher)' test certificate."

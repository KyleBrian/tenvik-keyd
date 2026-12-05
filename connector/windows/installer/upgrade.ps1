[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackagePath)
& (Join-Path $PSScriptRoot 'install.ps1') -PackagePath $PackagePath -Upgrade
if ($LASTEXITCODE -ne 0) { throw "Upgrade failed: $LASTEXITCODE" }

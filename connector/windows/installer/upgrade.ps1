[CmdletBinding()]
param([Parameter(Mandatory)][string]$PackagePath)
& (Join-Path $PSScriptRoot 'install.ps1') -PackagePath $PackagePath -Upgrade

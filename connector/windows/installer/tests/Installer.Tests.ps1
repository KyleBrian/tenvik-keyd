$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\common.ps1')
$script:passed = 0
function Assert-True([bool]$condition, [string]$message) {
    if (-not $condition) { throw "FAIL: $message" }
    $script:passed++
}
Assert-True ($script:ServiceName -eq 'Tenvik RouterOS Connector') 'Stable service name'
Assert-True ($script:ServiceAccount -eq 'NT AUTHORITY\LocalService') 'Least-privilege service account'
Assert-True ((Get-ServiceExecutable).EndsWith('Tenvik.RouterConnector.Worker.exe')) 'Executable path'
$rejected = $false
try { Assert-SafeDirectory ([IO.Path]::GetPathRoot($env:SystemDrive)) } catch { $rejected = $true }
Assert-True $rejected 'Filesystem root rejected'
Write-Output "Installer tests passed: $script:passed"

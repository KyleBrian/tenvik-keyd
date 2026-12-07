$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\common.ps1')
$script:passed = 0
function Assert-True([bool]$condition, [string]$message) {
    if (-not $condition) { throw "FAIL: $message" }
    $script:passed++
}
Assert-True ($script:ServiceName -eq 'Tenvik RouterOS Connector') 'Stable service name'
Assert-True ($script:ServiceAccount -eq 'NT AUTHORITY\LocalService') 'Least-privilege service account'
if ([Environment]::Is64BitOperatingSystem -and -not [string]::IsNullOrWhiteSpace($env:ProgramW6432)) {
    Assert-True ($script:ProgramFilesRoot -eq $env:ProgramW6432) '64-bit worker installs under native Program Files even when invoked from 32-bit PowerShell'
} else {
    Assert-True ($script:ProgramFilesRoot -eq $env:ProgramFiles) 'Program Files fallback on systems without a native 64-bit path'
}
Assert-True ((Get-ServiceExecutable).EndsWith('Tenvik.RouterConnector.Worker.exe')) 'Executable path'
$installerRoot = Split-Path $PSScriptRoot -Parent
$installScript = Get-Content (Join-Path $installerRoot 'install.ps1') -Raw
$commonScript = Get-Content (Join-Path $installerRoot 'common.ps1') -Raw
$enrollScript = Get-Content (Join-Path $installerRoot 'enroll-site.ps1') -Raw
$routerScript = Get-Content (Join-Path $installerRoot 'provision-router.ps1') -Raw
Assert-True ($installScript.Contains('enroll-site.ps1') -and $installScript.Contains('provision-router.ps1')) 'Integrated setup helpers are copied with the runtime'
Assert-True ($enrollScript.Contains('--enroll-site')) 'Single site enrollment command provisions both restricted identities'
Assert-True ($routerScript.Contains('--provision-router') -and $routerScript.Contains('Restart-Service')) 'Router provisioning reloads the worker allowlist'
Assert-True ($commonScript.Contains('GetAccessControl') -and $commonScript.Contains('GetAccessRules')) 'Storage ACL validation uses the .NET access-control API'
Assert-True (-not ($commonScript -match '(?im)^\s*(?:&\s*)?Get-Acl\b')) 'Storage ACL validation does not invoke Get-Acl or load Microsoft.PowerShell.Security'
$rejected = $false
try { Assert-SafeDirectory ($env:SystemDrive + '\') } catch { $rejected = $true }
Assert-True $rejected 'Filesystem root rejected'
Write-Output "Installer tests passed: $script:passed"

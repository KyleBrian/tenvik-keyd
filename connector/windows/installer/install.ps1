[CmdletBinding()]
param([string]$PackagePath = (Join-Path $PSScriptRoot '..\artifacts\win-x64'), [switch]$Upgrade)
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-WindowsPlatform
Assert-Elevated
$package = (Resolve-Path -LiteralPath $PackagePath -ErrorAction Stop).Path
$exe = Join-Path $package 'Tenvik.RouterConnector.Worker.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Connector executable missing: $package" }
Assert-SafeDirectory $script:InstallRoot
Assert-SafeDirectory $script:DataRoot
$existing = Get-Service -Name $script:ServiceName -ErrorAction SilentlyContinue
if ($existing -and -not $Upgrade) { throw 'Service already exists. Use upgrade.ps1.' }
if ($existing) { Assert-ServiceIdentity; Stop-ConnectorService }
New-Item -ItemType Directory -Path $script:InstallRoot -Force | Out-Null
Get-ChildItem -LiteralPath $script:InstallRoot -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $package '*') -Destination $script:InstallRoot -Recurse -Force
if (-not $existing) {
    & sc.exe create $script:ServiceName binPath= ('"{0}"' -f (Get-ServiceExecutable)) start= auto obj= $script:ServiceAccount password= ''
    if ($LASTEXITCODE -ne 0) { throw "Service registration failed (sc.exe exit $LASTEXITCODE)." }
    & sc.exe description $script:ServiceName 'Private outbound Tenvik RouterOS connector.'
    if ($LASTEXITCODE -ne 0) { throw 'Could not set service description.' }
}
else {
    & sc.exe config $script:ServiceName binPath= ('"{0}"' -f (Get-ServiceExecutable)) start= auto obj= $script:ServiceAccount password= ''
    if ($LASTEXITCODE -ne 0) { throw 'Could not update service registration.' }
}
& sc.exe sidtype $script:ServiceName unrestricted
if ($LASTEXITCODE -ne 0) { throw 'Could not enable service SID.' }
# This elevated one-time command creates protected root/secrets ACLs and initial settings.
& (Get-ServiceExecutable) --provision-settings
if ($LASTEXITCODE -ne 0) {
    if (-not (Test-Path -LiteralPath (Join-Path $script:DataRoot 'settings.json'))) {
        throw 'Initial settings provisioning failed.'
    }
}
Assert-StorageAcl $script:DataRoot
Assert-StorageAcl (Join-Path $script:DataRoot 'secrets')
Set-ServiceRecovery
Start-Service -Name $script:ServiceName
(Get-Service -Name $script:ServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
Assert-ServiceIdentity
Write-Output 'Tenvik RouterOS Connector installed and running; protected data preserved.'

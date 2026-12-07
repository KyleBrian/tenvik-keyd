[CmdletBinding()]
param(
    [string]$PackagePath = (Join-Path $PSScriptRoot 'payload'),
    [switch]$Upgrade,
    [string]$LogPath = (Join-Path $env:TEMP 'Tenvik-SiteRuntime-Install.log')
)
$transcriptStarted = $false
try {
    $logDirectory = Split-Path -Parent $LogPath
    if ($logDirectory) { New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null }
    Start-Transcript -Path $LogPath -Append -Force | Out-Null
    $transcriptStarted = $true
} catch {
    Write-Warning "Could not start the site runtime installation transcript: $($_.Exception.Message)"
}
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-WindowsPlatform
Assert-Elevated
$package = (Resolve-Path -LiteralPath $PackagePath -ErrorAction Stop).Path
$exe = Join-Path $package 'Tenvik.RouterConnector.Worker.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "Connector executable missing: $package" }
$node = Join-Path $package 'node.exe'
$discoveryAgent = Join-Path $package 'collector-agent.mjs'
$nodeLicense = Join-Path $package 'node-LICENSE.txt'
if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw 'Bundled Node runtime is missing; refusing a partial site installation.' }
if (-not (Test-Path -LiteralPath $discoveryAgent -PathType Leaf)) { throw 'Bundled discovery agent is missing; refusing a partial site installation.' }
if (-not (Test-Path -LiteralPath $nodeLicense -PathType Leaf)) { throw 'Bundled Node runtime license is missing; refusing an incomplete site package.' }
Assert-SafeDirectory $script:InstallRoot
Assert-SafeDirectory $script:DataRoot
$existing = Get-Service -Name $script:ServiceName -ErrorAction SilentlyContinue
$installDirectoryExists = Test-Path -LiteralPath $script:InstallRoot
if ($existing -and -not $Upgrade) { throw 'Service already exists. Use upgrade.ps1.' }
if (-not $existing -and $installDirectoryExists -and (Get-ChildItem -LiteralPath $script:InstallRoot -Force | Select-Object -First 1)) {
    throw 'Installation directory already contains files but the service is not registered. Inspect and recover manually; refusing to overwrite.'
}
if ($existing) { Assert-ServiceIdentity; Stop-ConnectorService }
New-Item -ItemType Directory -Path $script:InstallRoot -Force | Out-Null
Get-ChildItem -LiteralPath $script:InstallRoot -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force
Copy-Item -Path (Join-Path $package '*') -Destination $script:InstallRoot -Recurse -Force
foreach ($helper in @('common.ps1', 'enroll-site.ps1', 'provision-router.ps1')) {
    $source = Join-Path $PSScriptRoot $helper
    if (Test-Path -LiteralPath $source -PathType Leaf) {
        Copy-Item -LiteralPath $source -Destination (Join-Path $script:InstallRoot $helper) -Force
    }
}
if (-not $existing) {
    & sc.exe create $script:ServiceName binPath= ('"{0}"' -f (Get-ServiceExecutable)) start= auto obj= $script:ServiceAccount
    if ($LASTEXITCODE -ne 0) { throw "Service registration failed (sc.exe exit $LASTEXITCODE)." }
    & sc.exe description $script:ServiceName 'Private outbound Tenvik site runtime (RouterOS management and discovery).'
    if ($LASTEXITCODE -ne 0) { throw 'Could not set service description.' }
}
else {
    & sc.exe config $script:ServiceName binPath= ('"{0}"' -f (Get-ServiceExecutable)) start= auto obj= $script:ServiceAccount
    if ($LASTEXITCODE -ne 0) { throw 'Could not update service registration.' }
}
& sc.exe sidtype $script:ServiceName unrestricted
if ($LASTEXITCODE -ne 0) { throw 'Could not enable service SID.' }
& (Get-ServiceExecutable) --provision-settings
if ($LASTEXITCODE -ne 0 -and -not (Test-Path -LiteralPath (Join-Path $script:DataRoot 'settings.json'))) {
    throw 'Initial settings provisioning failed.'
}
Assert-StorageAcl $script:DataRoot
Assert-StorageAcl (Join-Path $script:DataRoot 'secrets')
Set-ServiceRecovery
Start-Service -Name $script:ServiceName
(Get-Service -Name $script:ServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
Assert-ServiceIdentity
Write-Output 'Tenvik site runtime installed and running; RouterOS management and discovery are supervised by one service.'
if ($transcriptStarted) { Stop-Transcript | Out-Null }

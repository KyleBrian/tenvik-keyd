[CmdletBinding(SupportsShouldProcess)]
param([switch]$PurgeProtectedData)
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-WindowsPlatform
Assert-Elevated
$svc = Get-Service -Name $script:ServiceName -ErrorAction SilentlyContinue
if ($svc) {
    Assert-ServiceIdentity
    Stop-ConnectorService
    & sc.exe delete $script:ServiceName | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Service removal failed.' }
}
if ($PurgeProtectedData) { throw 'Protected-data purge is not supported; data is retained for safe recovery.' }
if (Test-Path $script:InstallRoot) {
    if ($PSCmdlet.ShouldProcess($script:InstallRoot, 'Remove application binaries')) { Remove-Item -LiteralPath $script:InstallRoot -Recurse -Force }
}
Write-Output 'Service removed. Protected ProgramData was retained.'

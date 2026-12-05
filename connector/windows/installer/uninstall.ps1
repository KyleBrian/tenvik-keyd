[CmdletBinding()]
param()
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
if (Test-Path $script:InstallRoot) { Remove-Item -LiteralPath $script:InstallRoot -Recurse -Force }
Write-Output 'Service removed. Protected ProgramData was retained.'

[CmdletBinding()]
param()
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-WindowsPlatform
Assert-Elevated
$exe = Get-ServiceExecutable
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Tenvik site runtime is missing. Install Tenvik first.' }
Assert-ServiceIdentity
& $exe --provision-router
if ($LASTEXITCODE -ne 0) { throw "Router provisioning failed (exit $LASTEXITCODE)." }
# The management worker loads its local router allowlist once at startup.
# Restart the integrated service so the newly provisioned router is usable.
$service = Get-Service -Name $script:ServiceName
if ($service.Status -eq 'Running') {
    Restart-Service -Name $script:ServiceName -Force
}
else {
    Start-Service -Name $script:ServiceName
}
(Get-Service -Name $script:ServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))

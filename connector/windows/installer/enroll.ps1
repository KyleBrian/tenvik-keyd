[CmdletBinding()]
param()
. (Join-Path $PSScriptRoot 'common.ps1')
Assert-WindowsPlatform
Assert-Elevated
$exe = Get-ServiceExecutable
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Connector service executable is missing. Install the connector first.' }
Assert-ServiceIdentity
$service = Get-Service -Name $script:ServiceName
$wasRunning = $service.Status -eq 'Running'
if ($wasRunning) { Stop-ConnectorService }
try {
    & $exe --enroll
    if ($LASTEXITCODE -ne 0) { throw "Connector enrollment failed (exit $LASTEXITCODE)." }
}
finally {
    if ($wasRunning) {
        Start-Service -Name $script:ServiceName
        (Get-Service -Name $script:ServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
    }
}

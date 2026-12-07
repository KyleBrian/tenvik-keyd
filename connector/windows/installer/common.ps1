Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$script:ServiceName = 'Tenvik RouterOS Connector'
$script:ServiceAccount = 'NT AUTHORITY\LocalService'
# The NSIS installer may invoke 32-bit Windows PowerShell on a 64-bit host.
# In that process, ProgramFiles resolves to Program Files (x86). The bundled
# RouterOS worker is win-x64, so always install it under the native Program
# Files directory when Windows exposes ProgramW6432.
$script:ProgramFilesRoot = if ([Environment]::Is64BitOperatingSystem -and -not [string]::IsNullOrWhiteSpace($env:ProgramW6432)) {
    $env:ProgramW6432
} else {
    $env:ProgramFiles
}
$script:InstallRoot = Join-Path $script:ProgramFilesRoot 'Tenvik\RouterConnector'
$script:DataRoot = Join-Path $env:ProgramData 'Tenvik\RouterConnector'
$script:ServiceSidName = 'NT SERVICE\Tenvik RouterOS Connector'
function Assert-WindowsPlatform {
    if ($env:OS -ne 'Windows_NT') { throw 'Windows is required.' }
}
function Assert-Elevated {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($id)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run from elevated PowerShell.' }
}
function Assert-SafeDirectory([string]$Path) {
    $cursor = [IO.Path]::GetFullPath($Path)
    if ($cursor -eq [IO.Path]::GetPathRoot($cursor)) { throw "Refusing filesystem root: $cursor" }
    while ($cursor) {
        $item = Get-Item -LiteralPath $cursor -Force -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "Reparse-point ancestor rejected: $cursor" }
        $parent = [IO.Directory]::GetParent($cursor)
        if (-not $parent) { break }
        $cursor = $parent.FullName
    }
}
function Get-ServiceExecutable { Join-Path $script:InstallRoot 'Tenvik.RouterConnector.Worker.exe' }
function Assert-ServiceIdentity {
    $svc = Get-CimInstance Win32_Service -Filter "Name='$($script:ServiceName)'"
    if (-not $svc) { throw 'Service is not registered.' }
    if ($svc.StartName -notin @($script:ServiceAccount, 'NT AUTHORITY\LocalService')) { throw "Unexpected service account: $($svc.StartName)" }
    $expected = [IO.Path]::GetFullPath((Get-ServiceExecutable))
    $actual = [regex]::Match($svc.PathName, '^\s*"?(.+?\.exe)"?(?:\s|$)', 'IgnoreCase').Groups[1].Value
    if (-not $actual -or [IO.Path]::GetFullPath($actual) -ine $expected) { throw 'Service executable path mismatch.' }
}
function Stop-ConnectorService {
    $svc = Get-Service -Name $script:ServiceName -ErrorAction SilentlyContinue
    if ($svc -and $svc.Status -ne 'Stopped') {
        Stop-Service -Name $script:ServiceName -Force
        (Get-Service -Name $script:ServiceName).WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }
}
function Set-ServiceRecovery {
    & sc.exe failure $script:ServiceName reset= 86400 actions= restart/5000/restart/15000/none/0 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Service recovery configuration failed.' }
    & sc.exe failureflag $script:ServiceName 1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Service failure flag configuration failed.' }
}
function Assert-StorageAcl([string]$Path) {
    # Use the .NET ACL API directly. Get-Acl loads Microsoft.PowerShell.Security,
    # whose ObjectSecurity type-data registration is unreliable in the
    # Windows PowerShell 5.1 process launched by the NSIS installer.
    $directory = [IO.DirectoryInfo]::new($Path)
    if (-not $directory.Exists) { throw "Storage directory does not exist: $Path" }
    try {
        $acl = $directory.GetAccessControl([Security.AccessControl.AccessControlSections]::Access)
    } catch {
        throw "Could not read storage ACL for $Path using the .NET access-control API: $($_.Exception.Message)"
    }
    if (-not $acl.AreAccessRulesProtected) { throw "ACL inheritance enabled: $Path" }

    # Compare SIDs rather than account display names so localized Windows
    # installations do not change the security decision.
    $allowedNames = @($script:ServiceSidName, 'NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators')
    $allowedSids = @{}
    foreach ($name in $allowedNames) {
        try {
            $sid = ([Security.Principal.NTAccount]::new($name)).Translate([Security.Principal.SecurityIdentifier]).Value
            $allowedSids[$sid] = $name
        } catch {
            throw "Could not resolve required storage ACL principal '$name': $($_.Exception.Message)"
        }
    }

    $seenSids = @{}
    $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    foreach ($rule in $rules) {
        $sid = $rule.IdentityReference.Value
        if ($rule.AccessControlType -ne [Security.AccessControl.AccessControlType]::Allow -or
            -not $allowedSids.ContainsKey($sid) -or
            (($rule.FileSystemRights -band [Security.AccessControl.FileSystemRights]::FullControl) -ne [Security.AccessControl.FileSystemRights]::FullControl)) {
            throw "Unexpected ACL entry on $Path (SID: $sid; Type: $($rule.AccessControlType); Rights: $($rule.FileSystemRights))."
        }
        $seenSids[$sid] = $true
    }

    foreach ($sid in $allowedSids.Keys) {
        if (-not $seenSids.ContainsKey($sid)) { throw "Missing required storage ACL principal '$($allowedSids[$sid])' on $Path." }
    }
}

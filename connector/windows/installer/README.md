# Windows installer

Run from an elevated PowerShell session:

    .\install.ps1 -PackagePath .\artifacts\win-x64

Upgrade an existing verified installation:

    .\upgrade.ps1 -PackagePath .\artifacts\win-x64

Remove service and application binaries while retaining protected data:

    .\uninstall.ps1

The installer uses the LocalService account and enables the unrestricted service SID. It refuses unexpected service registrations and unsafe paths. Protected data under ProgramData is retained by default. Purging protected data is intentionally unsupported.

This package does not enroll with Tenvik cloud, contact routers, or execute RouterOS commands.

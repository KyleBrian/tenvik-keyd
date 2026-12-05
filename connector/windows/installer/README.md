# Windows installer

Extract the Windows x64 installer artifact. Open PowerShell as Administrator in the extracted directory and run:

    .\install.ps1

Upgrade an existing verified installation with:

    .\upgrade.ps1 -PackagePath .\payload

Remove the service and application binaries while retaining protected settings and secrets:

    .\uninstall.ps1

The installer uses the LocalService account and enables the unrestricted service SID. It refuses unexpected service registrations and unsafe paths. Protected data under ProgramData is retained by default. Purging protected data is intentionally unsupported.

If installation is interrupted after service registration, rerun the installer with the upgrade switch:

    .\install.ps1 -PackagePath .\payload -Upgrade

This package does not enroll with Tenvik cloud, contact routers, or execute RouterOS commands.

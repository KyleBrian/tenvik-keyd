# Tenvik RouterOS Connector — Windows Service

This project contains the Windows Service host, protected local storage, and the first PowerShell installation package for the private outbound-only connector.

## Install

Extract the Windows x64 installer artifact to a local directory. Open PowerShell as Administrator and run:

```powershell
.\install.ps1 -PackagePath .\win-x64
```

For an existing verified installation, use `upgrade.ps1 -PackagePath .\win-x64`. The installer stops the service, replaces only application binaries, preserves ProgramData, validates the registered executable and account, then starts the service.

To remove the service and application binaries while retaining settings and secrets:

```powershell
.\uninstall.ps1
```

## Protected storage

The default root is:

`%ProgramData%\Tenvik\RouterConnector\`

- `settings.json` — versioned non-secret settings.
- `secrets\cloud-connector.dpapi.json` — independently encrypted cloud connector identity.
- `secrets\router-credentials.dpapi.json` — independently encrypted RouterOS credentials.

DPAPI uses LocalMachine scope. The protected DACL grants full control only to the service SID, SYSTEM, and local Administrators. The service runs as NT AUTHORITY\LocalService with its unrestricted service SID enabled. Runtime checks fail closed if the service identity, ACL, settings, or secret envelopes are invalid.

Initial settings are provisioned by an elevated, one-time command after the service is registered. The command does not accept or log secrets and refuses to overwrite an existing settings file. Upgrades do not invoke provisioning over existing settings.

Uninstall preserves protected data. Protected-data purge is intentionally unsupported by this installer. A machine reimage or loss of DPAPI machine keys can make secrets unrecoverable; re-enrollment or credential replacement is then required.

## Phase boundary

The installer does not enroll with Tenvik cloud, make HTTP requests, contact routers, open RouterOS sockets, execute RouterOS commands, or change router configuration. It creates no production database objects.

## Build and test

```powershell
dotnet test .\Tenvik.RouterConnector.sln --configuration Release
dotnet build .\Tenvik.RouterConnector.sln --configuration Release
```

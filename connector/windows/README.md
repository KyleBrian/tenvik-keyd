# Tenvik RouterOS Connector — Windows Service

This project contains the Windows Service host, protected local storage, administrator-initiated cloud enrollment, and authenticated outbound heartbeat.

## Install

Extract the Windows x64 installer artifact. Open PowerShell as Administrator in the extracted directory and run:

```powershell
.\install.ps1
```

For an existing verified installation, use `upgrade.ps1 -PackagePath .\payload`. The current repository exposes connector creation through the authenticated `POST /api/network/connectors` management API; a dedicated frontend screen is not yet present. An administrator with `manageNetwork` permission creates the connector with its name and bound router IDs, then copies the returned management bearer token (shown once). Run the packaged `enroll.ps1` from elevated PowerShell. The token is read without echo, is never accepted as a command-line argument, and is stored using DPAPI. Restarting the service starts authenticated heartbeats.

To remove the service and application binaries while retaining settings and secrets:

```powershell
.\uninstall.ps1
```

## Protected storage

The default root is:

`%ProgramData%\Tenvik\RouterConnector\`

- `settings.json` — versioned non-secret settings, including the HTTPS cloud base URL and heartbeat interval.
- `secrets\cloud-connector.dpapi.json` — independently encrypted cloud connector bearer token.
- `secrets\router-credentials.dpapi.json` — independently encrypted RouterOS credentials.

DPAPI uses LocalMachine scope. The protected DACL grants full control only to the service SID, SYSTEM, and local Administrators. The service runs as NT AUTHORITY\LocalService with its unrestricted service SID enabled. Runtime checks fail closed if the service identity, ACL, settings, or secret envelopes are invalid.

The administrator enrollment command is explicit and one-time. It refuses to overwrite an existing cloud identity. To replace a revoked or compromised identity, revoke it in Tenvik and follow a separately documented credential recovery procedure; deleting secret files manually is not supported.

## Cloud communication

The connector makes outbound HTTPS POST requests to `/api/network/connectors/heartbeat` using the stored bearer token. Successful heartbeats update the connector's online status. Unauthorized credentials stop heartbeat attempts and require administrator action. Temporary network and server failures use bounded exponential backoff.

This phase does not poll queued operations, contact routers, open RouterOS sockets, execute RouterOS commands, or change router configuration. No production database migration is introduced.

## Build and test

```powershell
dotnet test .\Tenvik.RouterConnector.sln --configuration Release
dotnet build .\Tenvik.RouterConnector.sln --configuration Release
```

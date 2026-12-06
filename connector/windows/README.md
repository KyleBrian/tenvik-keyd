# Tenvik RouterOS Connector — Windows Service

This project contains the Windows Service host, DPAPI-protected local router allowlist, administrator-initiated enrollment, authenticated outbound polling, and the fixed read-only RouterOS reads plus the narrowly scoped fair-use simple-queue reconciliation operation.

## Install

Extract the Windows x64 installer artifact. Open PowerShell as Administrator in the extracted directory and run:

```powershell
.\install.ps1
```

For an existing verified installation, use `upgrade.ps1 -PackagePath .\payload`. The current repository exposes connector creation through the authenticated `POST /api/network/connectors` management API; a dedicated frontend screen is not yet present. An administrator with `manageNetwork` permission creates the connector with its name and bound router IDs, then copies the returned management bearer token (shown once). Run the packaged `enroll.ps1` from elevated PowerShell. The token is read without echo, is never accepted as a command-line argument, and is stored using DPAPI. Restarting the service starts authenticated heartbeats and operation polling. For each router bound to the connector in Tenvik, provision the matching local target from an elevated PowerShell console using the packaged worker executable with `--provision-router`. Enter the NAS device UUID, private LAN address, RouterOS API port (8728), username and password; password input is hidden. The command requires the explicit `TRUSTED-LAN` confirmation and stores the router mapping and password together in the DPAPI-protected credential envelope. Restart the service after provisioning.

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

The connector makes outbound HTTPS POST requests to `/api/network/connectors/heartbeat` and `/api/network/connectors/poll`, then submits bounded results to `/api/network/connectors/operations/{id}/result`. The Windows runtime v1.2.0 has fixed handlers for system resource, system identity, active PPPoE sessions, active hotspot sessions, tenant-owned simple-queue reconciliation, and tenant-scoped orphan fair-use queue cleanup. Session reads require v1.1.0 or later; fair-use queue reconciliation requires v1.2.0 or later. Queue operations accept only a typed tenant/subscriber desired state; arbitrary RouterOS command words are never accepted. Each PPPoE or hotspot snapshot is bounded to 100 rows. Larger responses fail closed with a typed error rather than returning a partial snapshot. Router IDs are resolved against the locally provisioned DPAPI allowlist; hostnames, addresses and credentials never arrive in cloud jobs. Unknown router IDs fail closed. Leases and fencing generations are returned unchanged with the result so the cloud can reject stale work.

### RouterOS transport boundary

This first Windows runtime uses the RouterOS plaintext API on a private or link-local LAN address. Provisioning requires an explicit `TRUSTED-LAN` confirmation. It rejects public IP targets and port 8729; API-SSL and certificate pinning are not yet implemented. Do not use this runtime across an untrusted network or expose the RouterOS API to the public internet. The connector initiates only outbound HTTPS to Tenvik; RouterOS traffic remains on the local network. The only writes supported by v1.2.0 are reconciliation of simple queues carrying the exact Tenvik tenant/subscriber ownership comment and cleanup of orphaned queues carrying the tenant's Tenvik ownership marker. Reconciliation verifies the complete desired queue set by read-back before removing obsolete queues; orphan cleanup receives compact SHA-256 owner hashes, removes only tenant-owned queues whose decoded owner hash is absent from that active set, and verifies no orphan markers remain. The active-owner payload is bounded to 6,000 entries. It does not modify foreign/manual queues, firewall rules, subscriber credentials, profiles or disconnect sessions.

## Build and test

```powershell
dotnet test .\Tenvik.RouterConnector.sln --configuration Release
dotnet build .\Tenvik.RouterConnector.sln --configuration Release
```
